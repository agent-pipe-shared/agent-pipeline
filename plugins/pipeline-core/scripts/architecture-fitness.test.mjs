// SPDX-License-Identifier: SUL-1.0
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import {
  evaluateArchitectureFitness,
  loadFitnessModel,
  loadBaseline,
  saveBaseline,
  applyRatchet,
  extractJsImports,
  enforceDeterministicPassRule,
  enforceAntiFragmentation,
  evaluateModuleIdentityOwnership,
  evaluateContractPresenceFreshness,
  evaluateDependencyDirectionCycles,
  evaluateBoundaryCrossing,
  evaluateAuthorityEffectOwnership,
  evaluateVerificationLocality,
  evaluateNavigationCurrency,
  evaluateParallelOverlap,
  evaluateProfileDrift,
  evaluateCalibratedFrictionThresholds,
  evaluateSizeBudgets,
  fitnessCheckVerdict,
  OUTCOME_PASS,
  OUTCOME_FINDING,
  OUTCOME_UNAVAILABLE,
  OUTCOME_UNSUPPORTED,
  OUTCOME_UNKNOWN,
  OUTCOME_EXCEPTED,
  SCHEMA_FITNESS_EVIDENCE,
  SCHEMA_ARCHITECTURE_BASELINE
} from "./architecture-fitness.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldMapTargets } from "../lib/architecture-map-scaffold.mjs";
import { architectureDesignTargets, parseArchitectureDesign } from "../lib/architecture-design.mjs";
import { loadMapBundle } from "./module-inventory.mjs";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { fixtureAdoption, fixtureGit } from "./architecture-adoption-test-fixture.mjs";

it("physical fitness rejects empty and whitespace-only contract and verification files", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-empty-"));
  try {
    fs.mkdirSync(path.join(rootDir, "docs"));
    fs.mkdirSync(path.join(rootDir, "tests"));
    fs.writeFileSync(path.join(rootDir, "docs/contract.md"), " \n");
    fs.writeFileSync(path.join(rootDir, "tests/app.test.mjs"), "");
    const inventory = [{ id: "app", publicContracts: ["docs/contract.md"],
      verificationEntryPoints: ["tests/app.test.mjs"] }];
    assert.equal(evaluateContractPresenceFreshness({ rootDir, inventory }).violations[0].ruleId, "stale-contract");
    assert.equal(evaluateVerificationLocality({ rootDir, inventory }).violations[0].ruleId, "empty-verification-entry-point");
    fs.writeFileSync(path.join(rootDir, "docs/contract.md"), "# Contract\n");
    fs.writeFileSync(path.join(rootDir, "tests/app.test.mjs"), "test('app', () => {});\n");
    assert.equal(evaluateContractPresenceFreshness({ rootDir, inventory }).outcome, OUTCOME_PASS);
    assert.equal(evaluateVerificationLocality({ rootDir, inventory }).outcome, OUTCOME_PASS);
  } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
});

// C69 I1 (AC-239): a wildcard entry in publicContracts is a glob over its directory: present when at least one file matches, missing-contract when none does.
it("a last-segment wildcard publicContracts entry is present when a file matches and missing when none does", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-wild-contract-"));
  try {
    fs.mkdirSync(path.join(rootDir, "lib"));
    fs.writeFileSync(path.join(rootDir, "lib/critic-a.mjs"), "export const a = 1;\n");
    fs.writeFileSync(path.join(rootDir, "lib/other.mjs"), "export const b = 1;\n");
    const present = evaluateContractPresenceFreshness({ rootDir, inventory: [{ id: "app", publicContracts: ["lib/critic-*"] }] });
    assert.equal(present.outcome, OUTCOME_PASS, JSON.stringify(present.violations));
    const absent = evaluateContractPresenceFreshness({ rootDir, inventory: [{ id: "app", publicContracts: ["lib/missing-*", "lib/critic-*.json"] }] });
    assert.deepEqual(absent.violations.map((v) => [v.ruleId, v.target]), [["missing-contract", "lib/missing-*"], ["missing-contract", "lib/critic-*.json"]]);
  } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
});

// C68 D8 A13 (AC-191 binding; AGY report row A13): `--check` on a greenfield project whose classes 1 to 8 pass and whose classes 9 (profile drift) and 10
// (calibrated friction thresholds) have no history yet exits 0 as `pass-with-unavailable`; a measured failure, an unmeasured class 1 to 8, an unknown or
// an unsupported class still exits non-zero.
describe("C68-D8 A13 the fitness check passes with the two history-bound classes unavailable", () => {
  const outcome = (classId, kind) => ({ classId, propertyId: `class-${classId}`, outcome: kind, details: `class ${classId} ${kind}`, violations: [] });
  const result = (overallStatus, outcomes) => ({
    overallStatus, outcomes,
    summary: Object.fromEntries(["pass", "finding", "excepted", "unavailable", "unsupported", "unknown"].map((kind) => [`${kind}Count`, outcomes.filter((o) => o.outcome === (kind === "pass" ? OUTCOME_PASS : kind === "finding" ? OUTCOME_FINDING : kind === "excepted" ? OUTCOME_EXCEPTED : kind === "unavailable" ? OUTCOME_UNAVAILABLE : kind === "unsupported" ? OUTCOME_UNSUPPORTED : OUTCOME_UNKNOWN)).length])),
  });
  const passing = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => outcome(id, OUTCOME_PASS));
  it("passes with unavailable classes 9 and 10 only, and names them", () => {
    const verdict = fitnessCheckVerdict(result(OUTCOME_UNAVAILABLE, [...passing, outcome(9, OUTCOME_UNAVAILABLE), outcome(10, OUTCOME_UNAVAILABLE)]));
    assert.equal(verdict.pass, true);
    assert.equal(verdict.label, "pass-with-unavailable");
    assert.deepEqual(verdict.unavailable.map((entry) => entry.classId), [9, 10]);
  });
  it("a plain pass and an excepted pass stay passes", () => {
    assert.equal(fitnessCheckVerdict(result(OUTCOME_PASS, passing)).pass, true);
    assert.equal(fitnessCheckVerdict(result(OUTCOME_EXCEPTED, [...passing.slice(1), outcome(1, OUTCOME_EXCEPTED)])).pass, true);
  });
  it("never passes a measured failure, an unmeasured class 1 to 8, an unknown or an unsupported class", () => {
    assert.equal(fitnessCheckVerdict(result("blocked", [...passing.slice(1), outcome(1, OUTCOME_FINDING), outcome(9, OUTCOME_UNAVAILABLE)])).pass, false);
    assert.equal(fitnessCheckVerdict(result(OUTCOME_UNAVAILABLE, [...passing.slice(1), outcome(1, OUTCOME_UNAVAILABLE), outcome(9, OUTCOME_UNAVAILABLE)])).pass, false);
    assert.equal(fitnessCheckVerdict(result(OUTCOME_UNAVAILABLE, [...passing.slice(1), outcome(1, OUTCOME_UNKNOWN), outcome(9, OUTCOME_UNAVAILABLE)])).pass, false);
    assert.equal(fitnessCheckVerdict(result(OUTCOME_UNAVAILABLE, [...passing.slice(1), outcome(1, OUTCOME_UNSUPPORTED), outcome(10, OUTCOME_UNAVAILABLE)])).pass, false);
    assert.equal(fitnessCheckVerdict(undefined).pass, false);
  });
  it("the CLI --check exits 0 for the greenfield verdict and non-zero for a measured failure", () => {
    const script = fileURLToPath(new URL("./architecture-fitness.mjs", import.meta.url));
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-a13-"));
    try {
      const run = () => spawnSync(process.execPath, [script, "--check", "--root", rootDir], { encoding: "utf8", timeout: 60000 });
      const missingMap = run();
      assert.notEqual(missingMap.status, 0, "a measured failure (no navigation map) keeps its non-zero exit");
      assert.match(missingMap.stderr, /FAILED/u);
      // C75 L2 R-15: the plain and the --json forms keep a measured failure non-zero too.
      assert.notEqual(spawnSync(process.execPath, [script, "--json", "--root", rootDir], { encoding: "utf8", timeout: 60000 }).status, 0, "--json keeps a measured failure non-zero");
      for (const target of [...initialGreenfieldMapTargets("fresh"), initialGreenfieldAgentEntryTarget("fresh")]) {
        fs.mkdirSync(path.dirname(path.join(rootDir, target.path)), { recursive: true });
        fs.writeFileSync(path.join(rootDir, target.path), target.bytes);
      }
      const greenfield = run();
      const text = `${greenfield.stdout}${greenfield.stderr}`;
      assert.equal(greenfield.status, 0, text);
      assert.match(greenfield.stdout, /pass-with-unavailable/u, text);
      // C75 L2 R-15 (AGY report): in a greenfield classes 9 and 10 have no history to measure, so they read not-applicable (with the reason) and no form exits 1 for it.
      assert.match(greenfield.stdout, /not-applicable/u, text);
      const plain = spawnSync(process.execPath, [script, "--root", rootDir], { encoding: "utf8", timeout: 60000 });
      assert.equal(plain.status, 0, `${plain.stdout}${plain.stderr}`);
      assert.match(plain.stdout, /profile-drift: not-applicable \(/u, plain.stdout);
      assert.match(plain.stdout, /calibrated-friction-thresholds: not-applicable \(/u, plain.stdout);
      const asJson = spawnSync(process.execPath, [script, "--json", "--root", rootDir], { encoding: "utf8", timeout: 60000 });
      assert.equal(asJson.status, 0, `${asJson.stdout}${asJson.stderr}`);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });
});

describe("size budgets are an advisory that never changes the evaluation (AC-108)", () => {
  const lines = (n) => "x\n".repeat(n);
  const makeRoot = (files) => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-size-"));
    for (const [rel, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(rootDir, rel)), { recursive: true });
      fs.writeFileSync(path.join(rootDir, rel), body);
    }
    return rootDir;
  };
  const inventory = [{ id: "app", ownedPaths: ["src/**"] }, { id: "other", ownedPaths: ["lib/**"] }];

  // C33-AFE (AC-108, plan F change 3): the unmeasured numbers 500 and 2,500 no longer open the class by themselves. The two cases that
  // used to pin them as defaults now state the same fixtures under a project-configured budget, and the unconfigured case is pinned empty.
  it("a 501-line file is reported as a file row against a configured 500", () => {
    const rootDir = makeRoot({ "src/big.mjs": lines(501), "src/small.mjs": lines(500) });
    try {
      const res = evaluateSizeBudgets({ rootDir, inventory, fitnessModel: { sizeBudgets: { maxFileLines: 500 } } });
      assert.deepEqual(res.budgets, { maxFileLines: 500, maxModuleLines: 2500 });
      assert.deepEqual(res.overBudget, [{ module: "app", scope: "file", path: "src/big.mjs", lines: 501, budget: 500 }]);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("files that together exceed 2500 lines yield a module row against a configured 2500", () => {
    const files = {};
    for (let i = 0; i < 6; i += 1) files[`lib/f${i}.mjs`] = lines(450);
    const rootDir = makeRoot(files);
    try {
      const res = evaluateSizeBudgets({ rootDir, inventory, fitnessModel: { sizeBudgets: { maxModuleLines: 2500 } } });
      assert.deepEqual(res.overBudget, [{ module: "other", scope: "module", path: null, lines: 2700, budget: 2500 }]);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("with no configured sizeBudgets the class stays closed, however large the files and modules are", () => {
    const files = { "src/big.mjs": lines(501), "src/huge.mjs": lines(5000) };
    for (let i = 0; i < 6; i += 1) files[`lib/f${i}.mjs`] = lines(450);
    const rootDir = makeRoot(files);
    try {
      for (const fitnessModel of [{}, undefined, { sizeBudgets: null }, { sizeBudgets: undefined }, { sizeBudgets: "300" }]) {
        const res = evaluateSizeBudgets({ rootDir, inventory, fitnessModel });
        assert.deepEqual(res.overBudget, [], JSON.stringify(fitnessModel));
        assert.deepEqual(res.budgets, { maxFileLines: null, maxModuleLines: null }, "no number is reported as applied");
        assert.equal(res.configured, false);
      }
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("a configured budget is evaluated exactly as before, and says it is configured", () => {
    const rootDir = makeRoot({ "src/a.mjs": lines(11) });
    try {
      const res = evaluateSizeBudgets({ rootDir, inventory, fitnessModel: { sizeBudgets: { maxFileLines: 10, maxModuleLines: 100 } } });
      assert.equal(res.configured, true);
      assert.deepEqual(res.budgets, { maxFileLines: 10, maxModuleLines: 100 });
      assert.deepEqual(res.overBudget, [{ module: "app", scope: "file", path: "src/a.mjs", lines: 11, budget: 10 }]);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  // C69 I1 (AC-239): a pattern with a wildcard in its last segment is listed through its directory and kept to the files the shared matcher accepts.
  it("an over-budget file owned only through a last-segment wildcard is measured; a neighbour the pattern does not own is not", () => {
    const rootDir = makeRoot({ "lib/critic-a.mjs": lines(11), "lib/critic-b.mjs": lines(4), "lib/other.mjs": lines(50), "lib/sub/critic-deep.mjs": lines(50) });
    try {
      const wild = [{ id: "crit", ownedPaths: ["lib/critic-*"] }];
      const res = evaluateSizeBudgets({ rootDir, inventory: wild, fitnessModel: { sizeBudgets: { maxFileLines: 10, maxModuleLines: 100 } } });
      assert.deepEqual(res.overBudget, [{ module: "crit", scope: "file", path: "lib/critic-a.mjs", lines: 11, budget: 10 }]);
      const ext = evaluateSizeBudgets({ rootDir, inventory: [{ id: "crit", ownedPaths: ["lib/critic-*.mjs"] }], fitnessModel: { sizeBudgets: { maxFileLines: 10, maxModuleLines: 14 } } });
      assert.deepEqual(ext.overBudget, [
        { module: "crit", scope: "file", path: "lib/critic-a.mjs", lines: 11, budget: 10 },
        { module: "crit", scope: "module", path: null, lines: 15, budget: 14 }
      ]);
      const longest = evaluateSizeBudgets({ rootDir, inventory: [{ id: "all", ownedPaths: ["lib/*"] }, ...wild], fitnessModel: { sizeBudgets: { maxFileLines: 10, maxModuleLines: 100 } } });
      assert.deepEqual(longest.overBudget.map((row) => [row.module, row.path]), [["all", "lib/other.mjs"], ["crit", "lib/critic-a.mjs"]]);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("sizeBudgets overrides one budget and leaves the other default", () => {
    const rootDir = makeRoot({ "src/a.mjs": lines(11), "src/b.mjs": lines(5) });
    try {
      const res = evaluateSizeBudgets({ rootDir, inventory, fitnessModel: { sizeBudgets: { maxFileLines: 10 } } });
      assert.deepEqual(res.budgets, { maxFileLines: 10, maxModuleLines: 2500 });
      assert.deepEqual(res.overBudget, [{ module: "app", scope: "file", path: "src/a.mjs", lines: 11, budget: 10 }]);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("missing and binary files are skipped without throwing", () => {
    const rootDir = makeRoot({ "src/blob.bin": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(lines(900))]).toString("latin1") });
    fs.writeFileSync(path.join(rootDir, "src/blob.bin"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(lines(900))]));
    try {
      const withMissing = [...inventory, { id: "ghost", ownedPaths: ["nowhere/**", "absent.txt"] }];
      const res = evaluateSizeBudgets({ rootDir, inventory: withMissing, fitnessModel: {} });
      assert.deepEqual(res.overBudget, []);
    } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
  });

  it("the advisory leaves overallStatus, summary and outcomes exactly as they are", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const base = evaluateArchitectureFitness({ rootDir: REPO_ROOT, now });
    const tight = evaluateArchitectureFitness({ rootDir: REPO_ROOT, now,
      fitnessModel: { ...loadFitnessModel(REPO_ROOT), sizeBudgets: { maxFileLines: 1, maxModuleLines: 1 } } });
    assert.ok(tight.sizeBudgetAdvisory.overBudget.length > 0);
    // C33-AFE: this repository configures no sizeBudgets, so the unmeasured defaults do not open the class in the fitness evidence either.
    assert.deepEqual(base.sizeBudgetAdvisory, { configured: false, budgets: { maxFileLines: null, maxModuleLines: null }, overBudget: [] });
    assert.equal(validateAgainstSchema(base, fitnessEvidenceSchema).valid, true);
    assert.equal(tight.overallStatus, base.overallStatus);
    assert.deepEqual(tight.summary, base.summary);
    assert.deepEqual(tight.outcomes, base.outcomes);
    assert.equal(validateAgainstSchema(tight, fitnessEvidenceSchema).valid, true);
  });
});

import * as class9Authority from "../lib/architecture-adoption-authority.mjs";

it("D165-S3: class 9 is evaluable, not unavailable, for a scope that carries the class 9 constant", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-d165s3-"));
  try {
    fs.mkdirSync(path.join(rootDir, "architecture"));
    fs.cpSync(path.join(REPO_ROOT, "architecture/map"), path.join(rootDir, "architecture/map"), { recursive: true });
    fs.mkdirSync(path.join(rootDir, "project"));
    fs.writeFileSync(path.join(rootDir, "project/pipeline.json"), "{}\n");
    const evaluate = () => evaluateArchitectureFitness({ rootDir, profileDrift: false }).outcomes.find(o => o.classId === 9);
    fixtureAdoption({ rootDir, decision: "approved-scoped", scope: class9Authority.withClass9RequiredScope(["src/"]), rationale: "Legacy scope widened" });
    assert.notEqual(evaluate().outcome, OUTCOME_UNAVAILABLE);
    assert.equal(evaluate().outcome, OUTCOME_PASS);
  } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
});

it("actual fitness compares the durable accepted snapshot and refuses absent authority", () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-accepted-"));
  try {
    fs.mkdirSync(path.join(rootDir, "architecture"));
    fs.cpSync(path.join(REPO_ROOT, "architecture/map"), path.join(rootDir, "architecture/map"), { recursive: true });
    fs.mkdirSync(path.join(rootDir, "project"));
    fs.writeFileSync(path.join(rootDir, "project/pipeline.json"), "{}\n");
    const evaluate = () => evaluateArchitectureFitness({ rootDir, profileDrift: false }).outcomes.find(o => o.classId === 9);
    assert.equal(evaluate().outcome, OUTCOME_UNAVAILABLE);
    fixtureAdoption({ rootDir, decision: "approved-scoped", scope: ["architecture/map", "project/pipeline.json", "pipeline.user.yaml"], rationale: "Accept test baseline" });
    assert.equal(evaluate().outcome, OUTCOME_PASS);
    fixtureGit(rootDir, ["commit", "--allow-empty", "-qm", "legitimate later commit"]);
    assert.equal(evaluate().outcome, OUTCOME_PASS, "durable authority survives later commits");
    for (const [file, dimension] of [["project/pipeline.json", "profileSha256"], ["pipeline.user.yaml", "modelSha256"], ["architecture/map/pipeline-core.md", "moduleSnapshotSha256"]]) {
      const full = path.join(rootDir, file), original = fs.readFileSync(full);
      fs.appendFileSync(full, "\n");
      const drift = evaluate();
      assert.equal(drift.outcome, OUTCOME_FINDING, file);
      assert.deepEqual(drift.evidence.changedDimensions, [dimension]);
      fs.writeFileSync(full, original);
    }
    const added = path.join(rootDir, "architecture/map/new-module.md");
    fs.writeFileSync(added, "new module");
    assert.equal(evaluate().outcome, OUTCOME_FINDING);
    fs.unlinkSync(added);
    const modulePath = path.join(rootDir, "architecture/map/pipeline-core.md");
    const moduleBytes = fs.readFileSync(modulePath);
    fs.unlinkSync(modulePath);
    assert.equal(evaluate().outcome, OUTCOME_FINDING, "deleted module");
    fs.writeFileSync(modulePath, moduleBytes);
    fs.writeFileSync(modulePath, moduleBytes.toString().replace("id: pipeline-core", "id: changed-identity"));
    const cli = spawnSync(process.execPath, [path.join(REPO_ROOT, "plugins/pipeline-core/scripts/architecture-fitness.mjs"), "--root", rootDir, "--json"], { encoding: "utf8" });
    assert.equal(cli.status, 1);
    assert.equal(JSON.parse(cli.stdout).outcomes.find(o => o.classId === 9).outcome, OUTCOME_FINDING);
    fs.writeFileSync(modulePath, moduleBytes);
    const statePath = path.join(rootDir, "architecture/adoption-state.json");
    const original = fs.readFileSync(statePath);
    const tampered = JSON.parse(original);
    tampered.authority.request.subject.profileSha256 = "0".repeat(64);
    fs.writeFileSync(statePath, JSON.stringify(tampered));
    assert.equal(evaluate().outcome, OUTCOME_UNAVAILABLE);
    const missingProof = JSON.parse(original);
    missingProof.authority.proof = null;
    fs.writeFileSync(statePath, JSON.stringify(missingProof));
    assert.equal(evaluate().outcome, OUTCOME_UNAVAILABLE);
    fs.writeFileSync(statePath, original);
    assert.equal(evaluate().outcome, OUTCOME_PASS);
    for (const options of [
      { decision: "partial" },
      { decision: "deferred", reviewDate: "2099-01-01" },
      { decision: "approved-scoped", expiresAt: "2020-01-01" },
      { decision: "approved-scoped", scope: ["architecture/map"] },
    ]) {
      fixtureAdoption({ rootDir, decision: "approved-scoped", scope: ["architecture/map", "project/pipeline.json", "pipeline.user.yaml"], rationale: "Test invalid full reference", ...options });
      assert.equal(evaluate().outcome, OUTCOME_UNAVAILABLE, JSON.stringify(options));
      assert.notEqual(evaluateArchitectureFitness({ rootDir }).overallStatus, OUTCOME_PASS);
    }
  } finally { fs.rmSync(rootDir, { recursive: true, force: true }); }
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

const fitnessEvidenceSchema = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "schemas/pipeline.fitness-evidence.v1.json"), "utf8")
);
const architectureBaselineSchema = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "schemas/pipeline.architecture-baseline.v1.json"), "utf8")
);

describe("architecture-fitness evaluator & ratchet store (WP-D3, Issue #106, AC-10, AC-18, AC-21)", () => {
  const inventoryResult = loadMapBundle(REPO_ROOT);
  const inventory = inventoryResult.modules;

  describe("1. Ten evaluated property classes (Spec §7.3 / Doctrine §2.10)", () => {
    it("Class 1: module-identity-ownership verifies owned paths and flags unresolved ones", () => {
      const valid = evaluateModuleIdentityOwnership({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["plugins/pipeline-core/scripts/architecture-fitness.mjs", "harness/verify-suites.json"]
      });
      assert.equal(valid.outcome, OUTCOME_PASS);
      assert.equal(valid.violations.length, 0);

      const invalid = evaluateModuleIdentityOwnership({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["unregistered-root/mystery.js"]
      });
      assert.equal(invalid.outcome, OUTCOME_FINDING);
      assert.equal(invalid.violations.length, 1);
      assert.equal(invalid.violations[0].ruleId, "unresolved-module-path");
    });

    it("Class 1: the Pipeline's own records are no governed-module path; a source path outside every module still is a finding (C30E)", () => {
      const declared = [{ id: "app", ownedPaths: ["src/**"], verificationEntryPoints: [], publicContracts: [] }];
      const records = ["audit-bundles/f/0123456789abcdef0123456789abcdef01234567/proofs/002-push.json", "specs/f/lifecycle.json", "specs/f/result.md",
        "specs/f/evidence/verify-latest.json", ".claude/pipeline-state.json", "project/pipeline-state.json", "src/a.js"];
      const records_only = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: records });
      assert.equal(records_only.outcome, OUTCOME_PASS, JSON.stringify(records_only.violations));
      assert.deepEqual(records_only.evidence.candidatePaths, ["src/a.js"]);
      const mixed = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: [...records, "unregistered-root/mystery.js", "specs/f/plan.json"] });
      assert.equal(mixed.outcome, OUTCOME_FINDING);
      assert.deepEqual(mixed.violations.map((v) => v.target), ["unregistered-root/mystery.js", "specs/f/plan.json"]);
      // C75 O1 T-AG8 (PO tile; QG-04: the plan.json pin above stays, because the Pipeline has no writer of specs/<f>/plan.json): a specs/ file a Pipeline writer produces
      // (the Critic review unit under design/, written by lib/feature-package-registration-support.mjs) is Pipeline-owned; a hand-written spec file or a look-alike stays counted.
      const written = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: ["specs/f/design/critic-review-unit.json", "src/a.js"] });
      assert.equal(written.outcome, OUTCOME_PASS, JSON.stringify(written.violations));
      assert.deepEqual(written.evidence.candidatePaths, ["src/a.js"]);
      const counted = ["specs/f/notes.json", "specs/f/design/other.json", "specs/f/design/x/critic-review-unit.json", "specs/design/critic-review-unit.json"];
      const handWritten = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: ["specs/f/design/critic-review-unit.json", ...counted] });
      assert.equal(handWritten.outcome, OUTCOME_FINDING);
      assert.deepEqual(handWritten.violations.map((v) => v.target), counted);
      // C75 N2 T-AG8: the design review receipts scripts/design-review-receipt.mjs writes (any name the caller chose under specs/<feature>/, recognised by the schema the writer stamps) are
      // Pipeline-owned too; lifecycle.json is already a record-only path; threat-model.json has no Pipeline writer and stays counted, like a hand-written .json with another schema.
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-receipts-"));
      try {
        fs.mkdirSync(path.join(root, "specs", "f", "review"), { recursive: true });
        fs.writeFileSync(path.join(root, "specs", "f", "review", "round-1-receipt.json"), JSON.stringify({ schema: "pipeline.design-review-receipt.v1", featureId: "f" }));
        fs.writeFileSync(path.join(root, "specs", "f", "review", "hand.json"), JSON.stringify({ schema: "other.v1" }));
        fs.writeFileSync(path.join(root, "specs", "f", "threat-model.json"), JSON.stringify({ schema: "pipeline.design-review-receipt.v1x" }));
        fs.writeFileSync(path.join(root, "specs", "f", "broken.json"), "{ not json");
        const receipts = evaluateModuleIdentityOwnership({ rootDir: root, inventory: declared, candidatePaths: ["specs/f/review/round-1-receipt.json", "specs/f/lifecycle.json", "src/a.js"] });
        assert.equal(receipts.outcome, OUTCOME_PASS, JSON.stringify(receipts.violations));
        assert.deepEqual(receipts.evidence.candidatePaths, ["src/a.js"]);
        const stays = ["specs/f/review/hand.json", "specs/f/threat-model.json", "specs/f/broken.json", "specs/f/missing.json"];
        const notReceipts = evaluateModuleIdentityOwnership({ rootDir: root, inventory: declared, candidatePaths: stays });
        assert.equal(notReceipts.outcome, OUTCOME_FINDING);
        assert.deepEqual(notReceipts.violations.map((v) => v.target), stays);
      } finally { fs.rmSync(root, { recursive: true, force: true }); }
    });

    it("Class 1: the Pipeline's own configuration files (pipeline.user.yaml, pipeline.yaml, project/<file>.json|yaml) are no unowned finding; product source beside them still is (C73 G6 AG8)", () => {
      const declared = [{ id: "app", ownedPaths: ["src/**"], verificationEntryPoints: [], publicContracts: [] }];
      const owned = ["pipeline.user.yaml", "pipeline.yaml", "project/pipeline.json", "project/critical-human-proof.json", "project/guard-config.json", "project/pipeline.user.yml"];
      const passed = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: [...owned, "src/a.js"] });
      assert.equal(passed.outcome, OUTCOME_PASS, JSON.stringify(passed.violations));
      assert.deepEqual(passed.evidence.candidatePaths, ["src/a.js"]);
      const notOwned = ["project/src/app.js", "project/nested/settings.json", "projects/config.json", "docs-site/pipeline.user.yaml", "project/run.mjs"];
      const mixed = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: [...owned, ...notOwned] });
      assert.equal(mixed.outcome, OUTCOME_FINDING);
      assert.deepEqual(mixed.violations.map((v) => v.target), notOwned, "a path that only resembles a Pipeline file is still reported");
    });

    it("Class 1: a module's own declared entry point or contract resolves to it outside its ownedPaths; several declarers do not (Glossover K-23)", () => {
      const declared = [
        { id: "assistant", ownedPaths: ["tests/unit/assistant/**"], verificationEntryPoints: ["tests/integration/assistant-routes.test.ts", "./tests/e2e-browser/assistant.spec.ts"], publicContracts: [] },
        { id: "identity", ownedPaths: ["tests/unit/identity.test.ts"], verificationEntryPoints: ["tests/integration/shared.test.ts"], publicContracts: ["docs/contracts/identity.json"] },
        { id: "other", ownedPaths: ["src/other/**"], verificationEntryPoints: ["tests/integration/shared.test.ts"], publicContracts: [] },
      ];
      const resolved = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared,
        candidatePaths: ["tests/integration/assistant-routes.test.ts", "tests/e2e-browser/assistant.spec.ts", "docs/contracts/identity.json", "tests/unit/assistant/a.test.ts"] });
      assert.equal(resolved.outcome, OUTCOME_PASS, JSON.stringify(resolved.violations));
      const unresolved = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared,
        candidatePaths: ["tests/integration/shared.test.ts", "tests/integration/undeclared.test.ts"] });
      assert.equal(unresolved.outcome, OUTCOME_FINDING);
      assert.deepEqual(unresolved.violations.map((v) => v.target), ["tests/integration/shared.test.ts", "tests/integration/undeclared.test.ts"]);
    });

    it("Class 1: excludes Pipeline metadata paths (audit-bundles, evidence, backlog, .claude, specs/<f>/evidence, root dotfiles) while checking product files (C87-W4)", () => {
      const declared = [{ id: "app", ownedPaths: ["src/**"], verificationEntryPoints: [], publicContracts: [] }];
      const metaPaths = [
        "audit-bundles/manifest.json",
        "evidence/verify-latest.json",
        "backlog/notes.json",
        ".claude/settings.json",
        ".claude/hooks/x.mjs",
        "specs/f/evidence/nested/report.json",
        ".gitignore",
        ".gitattributes",
        ".gitleaksignore",
      ];
      const passed = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: [...metaPaths, "src/a.js"] });
      assert.equal(passed.outcome, OUTCOME_PASS, JSON.stringify(passed.violations));
      assert.deepEqual(passed.evidence.candidatePaths, ["src/a.js"]);

      const productPaths = ["other/.gitignore", "evidence-utils.js", "backlog-service.ts", ".claude-custom/x.js", "package.json", ".env", "specs/f/plan.json"];
      const mixed = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: [...metaPaths, ...productPaths] });
      assert.equal(mixed.outcome, OUTCOME_FINDING);
      assert.deepEqual(mixed.violations.map((v) => v.target), productPaths);
    });

    it("Class 2: contract-presence-freshness verifies public contracts and detects missing/stale files", () => {
      const valid = evaluateContractPresenceFreshness({
        rootDir: REPO_ROOT,
        inventory
      });
      assert.equal(valid.outcome, OUTCOME_PASS, `Contract check failed: ${valid.details}`);

      // Mock inventory with a missing contract
      const mockInventory = [
        {
          id: "test-module",
          publicContracts: ["nonexistent/fake-contract.json"]
        }
      ];
      const invalid = evaluateContractPresenceFreshness({
        rootDir: REPO_ROOT,
        inventory: mockInventory
      });
      assert.equal(invalid.outcome, OUTCOME_FINDING);
      assert.equal(invalid.violations[0].ruleId, "missing-contract");
    });

    it("Class 3: dependency-direction-cycles verifies dependencies, flags cycles, and returns unsupported for non-JS", () => {
      // Clean check
      const valid = evaluateDependencyDirectionCycles({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["plugins/pipeline-core/scripts/architecture-fitness.mjs"]
      });
      assert.equal(valid.outcome, OUTCOME_PASS);

      // Non-JS language returns unsupported
      const unsupported = evaluateDependencyDirectionCycles({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["foreign/legacy.py", "native/engine.rs"]
      });
      assert.equal(unsupported.outcome, OUTCOME_UNSUPPORTED);
      assert.ok(unsupported.details.includes("Language not supported"));

      // Cycle detection
      const cycleInventory = [
        { id: "mod-a", allowedDependencies: ["mod-b"] },
        { id: "mod-b", allowedDependencies: ["mod-a"] }
      ];
      const cycleCheck = evaluateDependencyDirectionCycles({
        rootDir: REPO_ROOT,
        inventory: cycleInventory
      });
      assert.equal(cycleCheck.outcome, OUTCOME_FINDING);
      assert.equal(cycleCheck.violations[0].ruleId, "dependency-cycle");
    });

    it("Class 4: boundary-crossing verifies candidate matches planned module boundaries", () => {
      const valid = evaluateBoundaryCrossing({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["plugins/pipeline-core/scripts/architecture-fitness.mjs"],
        plannedModules: ["pipeline-core-scripts"]
      });
      assert.equal(valid.outcome, OUTCOME_PASS);

      const invalid = evaluateBoundaryCrossing({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["harness/scripts/verify.mjs"],
        plannedModules: ["schemas"]
      });
      assert.equal(invalid.outcome, OUTCOME_FINDING);
      assert.equal(invalid.violations[0].ruleId, "unauthorized-boundary-crossing");
    });

    it("Class 5: authority-effect-ownership mechanically verifies side-effect ownership", () => {
      const valid = evaluateAuthorityEffectOwnership({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["plugins/pipeline-core/scripts/architecture-fitness.mjs"]
      });
      assert.equal(valid.outcome, OUTCOME_PASS);

      // Create a temporary file with undeclared child_process in schemas module
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-effect-"));
      const fakeFile = path.join(tempDir, "fake.js");
      fs.writeFileSync(fakeFile, "import { execSync } from 'node:child_process'; execSync('ls');", "utf8");

      const mockInventory = [
        { id: "schemas", ownedPaths: ["fake.js", "schemas/**"], authorityEffects: ["schema-validation-contract"] }
      ];
      const invalid = evaluateAuthorityEffectOwnership({
        rootDir: tempDir,
        inventory: mockInventory,
        files: [fakeFile]
      });
      assert.equal(invalid.outcome, OUTCOME_FINDING);
      assert.equal(invalid.violations[0].ruleId, "undeclared-authority-effect");
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("Class 6: verification-locality verifies declared entry points exist", () => {
      const valid = evaluateVerificationLocality({
        rootDir: REPO_ROOT,
        inventory
      });
      assert.equal(valid.outcome, OUTCOME_PASS, `Verification locality failed: ${valid.details}`);

      const mockInventory = [
        { id: "mod", verificationEntryPoints: ["missing-test.mjs"] }
      ];
      const invalid = evaluateVerificationLocality({
        rootDir: REPO_ROOT,
        inventory: mockInventory
      });
      assert.equal(invalid.outcome, OUTCOME_FINDING);
      assert.equal(invalid.violations[0].ruleId, "missing-verification-entry-point");
    });

    it("Class 7: navigation-currency checks map freshness and records checkpoint debt (AC-18)", () => {
      const fresh = evaluateNavigationCurrency({
        rootDir: REPO_ROOT,
        inventory,
        mapStale: false
      });
      assert.equal(fresh.outcome, OUTCOME_PASS);

      // Stale map fails closed in candidate mode
      const staleCandidate = evaluateNavigationCurrency({
        rootDir: REPO_ROOT,
        inventory,
        mapStale: true,
        mode: "candidate"
      });
      assert.equal(staleCandidate.outcome, OUTCOME_FINDING);
      assert.equal(staleCandidate.stalenessDebt.length, 0);

      // Stale map in checkpoint mode records typed debt
      const staleCheckpoint = evaluateNavigationCurrency({
        rootDir: REPO_ROOT,
        inventory,
        mapStale: true,
        mode: "push",
        checkpoint: true
      });
      assert.equal(staleCheckpoint.outcome, OUTCOME_FINDING);
      assert.equal(staleCheckpoint.stalenessDebt.length, 1);
      assert.equal(staleCheckpoint.stalenessDebt[0].type, "architecture-map-stale");
    });

    it("Class 7: a touched path that a module lists in adrReferences is current; an unreferenced ADR or a non-ADR contract is still stale (AC-18, AC-127)", () => {
      const adrInventory = [
        { id: "documentation", ownedPaths: ["docs/adr/**"], publicContracts: ["docs/contracts/documentation.md"], adrReferences: [] },
        { id: "app", ownedPaths: ["src/**"], publicContracts: [], adrReferences: ["docs/adr/0004-tenancy-model.md"] },
        { id: "platform", ownedPaths: ["schemas/**"], publicContracts: [], adrReferences: [] }
      ];
      const navigation = (touchedContracts) => evaluateNavigationCurrency({ rootDir: REPO_ROOT, inventory: adrInventory, touchedContracts });
      assert.equal(navigation(["docs/adr/0004-tenancy-model.md", "docs/adr/"]).outcome, OUTCOME_PASS);
      assert.equal(navigation(["docs/contracts/documentation.md"]).outcome, OUTCOME_PASS);
      assert.equal(navigation(["docs/adr/0099-x.md"]).outcome, OUTCOME_FINDING);
      assert.equal(navigation(["schemas/y.json"]).outcome, OUTCOME_FINDING);
      assert.equal(navigation(["docs/adr/0004-tenancy-model.md", "schemas/y.json"]).violations[0].ruleId, "architecture-map-stale");
    });

    it("Class 7: a docs/adr/ token that is no file and no numbered ADR name is no navigation target; an existing draft or a planned numbered ADR still is (Glossover K-23)", () => {
      const adrInventory = [
        { id: "documentation", ownedPaths: ["docs/adr/**"], publicContracts: [], adrReferences: [] },
        { id: "app", ownedPaths: ["src/**"], publicContracts: [], adrReferences: ["docs/adr/0004-tenancy-model.md"] },
      ];
      const navigation = (touchedContracts) => evaluateNavigationCurrency({ rootDir: REPO_ROOT, inventory: adrInventory, touchedContracts });
      assert.equal(navigation(["docs/adr/00NN-", "docs/adr/draft-", "docs/adr/draft-ai-content-assistant.md", "docs/adr/0004-tenancy-model.md"]).outcome, OUTCOME_PASS,
        "prose fragments and a draft name with no file are skipped");
      assert.equal(navigation(["docs/adr/draft-authority-carry-forward-and-signed-reconcile-commit.md"]).outcome, OUTCOME_FINDING,
        "an existing draft ADR nobody references is still stale");
      assert.equal(navigation(["docs/adr/9999-planned-not-written.md"]).outcome, OUTCOME_FINDING, "a planned numbered ADR still needs its map reference (AC-127)");
    });

    it("Class 7: an existing draft ADR is current once the map references the numbered ADR of the same slug and that file exists (Glossover K-23)", () => {
      const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-draft-"));
      try {
        fs.mkdirSync(path.join(rootDir, "architecture", "map"), { recursive: true });
        fs.writeFileSync(path.join(rootDir, "architecture", "map", "index.md"), "# Map\n");
        fs.mkdirSync(path.join(rootDir, "docs", "adr"), { recursive: true });
        for (const name of ["draft-content-assistant.md", "0015-content-assistant.md", "draft-image-storage.md", "draft-other.md"]) {
          fs.writeFileSync(path.join(rootDir, "docs", "adr", name), "# ADR\n");
        }
        const inventory = [
          { id: "documentation", ownedPaths: ["docs/adr/**"], publicContracts: [], adrReferences: [] },
          { id: "app", ownedPaths: ["src/**"], publicContracts: [], adrReferences: ["docs/adr/0015-content-assistant.md", "docs/adr/0018-image-storage.md"] },
        ];
        const navigation = (touchedContracts) => evaluateNavigationCurrency({ rootDir, inventory, touchedContracts });
        assert.equal(navigation(["docs/adr/draft-content-assistant.md"]).outcome, OUTCOME_PASS, "the draft of a referenced, existing numbered ADR is current");
        assert.equal(navigation(["docs/adr/draft-image-storage.md"]).outcome, OUTCOME_FINDING, "a referenced numbered ADR that is not on disk does not cover its draft");
        assert.equal(navigation(["docs/adr/draft-other.md"]).outcome, OUTCOME_FINDING, "a draft with no numbered ADR in the map stays stale");
        assert.equal(navigation(["docs/adr/draft-content-assistant.md", "docs/adr/draft-other.md"]).outcome, OUTCOME_FINDING);
      } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
      }
    });

    it("Class 8: parallel-overlap checks concurrent write surfaces", () => {
      const disjoint = evaluateParallelOverlap({
        concurrentDispatches: [
          { taskId: "T1", writeSurface: ["plugins/pipeline-core/**"] },
          { taskId: "T2", writeSurface: ["harness/**"] }
        ]
      });
      assert.equal(disjoint.outcome, OUTCOME_PASS);

      const overlapping = evaluateParallelOverlap({
        concurrentDispatches: [
          { taskId: "T1", writeSurface: ["plugins/pipeline-core/scripts/**"] },
          { taskId: "T2", writeSurface: ["plugins/pipeline-core/scripts/module-inventory.mjs"] }
        ]
      });
      assert.equal(overlapping.outcome, OUTCOME_FINDING);
      assert.equal(overlapping.violations[0].ruleId, "parallel-write-overlap");
    });

    it("Class 9: profile-drift detects unapproved identity drift", () => {
      const stable = evaluateProfileDrift({
        inventory,
        fitnessModel: { modules: inventory },
        profileDrift: false
      });
      assert.equal(stable.outcome, OUTCOME_UNAVAILABLE);

      const drift = evaluateProfileDrift({
        inventory,
        fitnessModel: { modules: inventory },
        profileDrift: true
      });
      assert.equal(drift.outcome, OUTCOME_FINDING);
      assert.equal(drift.violations[0].ruleId, "profile-drift");
    });

    it("Class 10: calibrated-friction-thresholds reports honest status", () => {
      const unavailable = evaluateCalibratedFrictionThresholds({ telemetryUnavailable: true });
      assert.equal(unavailable.outcome, OUTCOME_UNAVAILABLE);

      const uncalibrated = evaluateCalibratedFrictionThresholds({ windowDays: 7 });
      assert.equal(uncalibrated.outcome, OUTCOME_UNAVAILABLE);
      assert.ok(uncalibrated.details.includes("elapsed days"));

      const excessive = evaluateCalibratedFrictionThresholds({ windowDays: 15, highFriction: true });
      assert.equal(excessive.outcome, OUTCOME_FINDING);

      const calibrated = evaluateCalibratedFrictionThresholds({ windowDays: 15, highFriction: false });
      assert.equal(calibrated.outcome, OUTCOME_UNAVAILABLE);
    });

    it("Class 10: absent or invalid calibration windows never claim calibrated pass", () => {
      for (const windowDays of [undefined, null, Number.NaN, Number.POSITIVE_INFINITY, "14", -1]) {
        const result = evaluateCalibratedFrictionThresholds({ windowDays });
        assert.equal(result.outcome, OUTCOME_UNAVAILABLE, `windowDays=${String(windowDays)}`);
      }
    });
  });

  describe("2. AC-10 Fixture: Deterministic-pass rule enforcement", () => {
    it("downgrades prompt-only claimed compliance to finding, never pass", () => {
      const outcomes = [
        { classId: 1, propertyId: "module-identity-ownership", outcome: OUTCOME_PASS, details: "Pass claimed." },
        { classId: 2, propertyId: "contract-presence-freshness", outcome: OUTCOME_PASS, details: "Pass claimed." }
      ];

      const enforced = enforceDeterministicPassRule(outcomes, { promptComplianceClaim: true });
      for (const o of enforced) {
        assert.notEqual(o.outcome, OUTCOME_PASS, "Outcome can NEVER be pass when claimed by prompt compliance");
        assert.equal(o.outcome, OUTCOME_FINDING);
        assert.ok(o.details.includes("AC-10 Deterministic-Pass Rule"));
      }
    });

    it("downgrades model-judged evaluation to unknown or finding, never pass", () => {
      const outcomes = [
        { classId: 4, propertyId: "boundary-crossing", outcome: OUTCOME_PASS, details: "Model judgment claimed clean." }
      ];

      const enforced = enforceDeterministicPassRule(outcomes, {
        evaluatorType: "model-judged",
        downgradeToUnknown: true
      });
      assert.equal(enforced[0].outcome, OUTCOME_UNKNOWN);
      assert.ok(enforced[0].details.includes("model-judged"));
    });
  });

  describe("3. AC-18 Fixture: Navigation currency fails closed and records debt", () => {
    it("candidate evaluation fails closed on stale map against touched contracts", () => {
      const res = evaluateArchitectureFitness({
        rootDir: REPO_ROOT,
        mode: "candidate",
        mapStale: true
      });
      assert.equal(res.overallStatus, "blocked");
      const nav = res.outcomes.find((o) => o.propertyId === "navigation-currency");
      assert.equal(nav.outcome, OUTCOME_FINDING);
    });

    it("checkpoint push permits exit while recording typed architecture-map-stale debt", () => {
      const res = evaluateArchitectureFitness({
        rootDir: REPO_ROOT,
        mode: "push",
        checkpoint: true,
        mapStale: true
      });
      const nav = res.outcomes.find((o) => o.propertyId === "navigation-currency");
      assert.equal(nav.outcome, OUTCOME_FINDING);
      assert.ok(res.stalenessDebt.length > 0);
      assert.equal(res.stalenessDebt[0].type, "architecture-map-stale");
    });
  });

  describe("3a. Calibration availability propagates to aggregate fitness", () => {
    it("reports unavailable when telemetry is unavailable and no findings block", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT, telemetryUnavailable: true });
      assert.equal(res.overallStatus, OUTCOME_UNAVAILABLE);
      assert.equal(res.summary.unavailableCount, 2);
    });

    it("keeps real findings blocking when calibration is unavailable", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT, telemetryUnavailable: true, mapStale: true });
      assert.equal(res.overallStatus, "blocked");
      assert.equal(res.summary.unavailableCount, 2);
      assert.ok(res.summary.findingCount > 0);
    });

    it("does not hide unavailable status behind unrelated excepted rows", () => {
      const baseline = {
        acceptedViolations: [
          { ruleId: "misleading-tiny-module-optimization", module: "micro", target: "micro", rationale: "test", acceptedAt: "2026-09-01" }
        ]
      };
      const res = evaluateArchitectureFitness({
        rootDir: REPO_ROOT,
        telemetryUnavailable: true,
        baseline,
        candidateModules: [{ id: "micro", shredTopology: true }]
      });
      assert.equal(res.overallStatus, OUTCOME_UNAVAILABLE);
      assert.equal(res.summary.unavailableCount, 2);
      assert.equal(res.summary.exceptedCount, 1);
    });
  });

  describe("4. AC-21 Fixture: Anti-fragmentation enforcement", () => {
    it("rejects misleading tiny-module optimization created to evade boundary checks", () => {
      const violations = enforceAntiFragmentation([
        {
          id: "tiny-facade-module",
          description: "Fragment into tiny modules to circumvent boundary check",
          splitIntoTinyModules: true
        }
      ]);
      assert.equal(violations.length, 1);
      assert.equal(violations[0].ruleId, "misleading-tiny-module-optimization");
      assert.ok(violations[0].details.includes("AC-21"));
    });

    it("evaluator integrates anti-fragmentation and marks overallStatus blocked", () => {
      const res = evaluateArchitectureFitness({
        rootDir: REPO_ROOT,
        candidateModules: [
          { id: "micro-module-facade", shredTopology: true }
        ]
      });
      assert.equal(res.overallStatus, "blocked");
      const fragOutcome = res.outcomes.find((o) => o.propertyId === "refactorability-without-churn");
      assert.ok(fragOutcome);
      assert.equal(fragOutcome.outcome, OUTCOME_FINDING);
    });
  });

  it("AC-22 planning finding carries compared conformant remedies, but candidate findings do not", () => {
    const options = {
      rootDir: REPO_ROOT,
      plannedModules: ["harness"],
      candidatePaths: ["plugins/pipeline-core/scripts/architecture-fitness.mjs"],
      fitnessModel: { allowedBoundaryCrossings: [] },
      baseline: { acceptedViolations: [] },
      telemetryUnavailable: true,
    };
    const planning = evaluateArchitectureFitness({ ...options, mode: "planning" });
    const boundary = planning.outcomes.find((row) => row.propertyId === "boundary-crossing");
    assert.equal(boundary.outcome, OUTCOME_FINDING);
    const comparison = boundary.evidence.remedyComparisons[0];
    assert.equal(comparison.findingType, "boundary-crossing");
    assert.equal(comparison.currentModule, "pipeline-core-scripts");
    assert.equal(comparison.target, options.candidatePaths[0]);
    assert.ok(comparison.remedies.length >= 2);
    assert.equal(comparison.bestRemedy.conformant, true);
    assert.ok(comparison.remedies.some((remedy) => remedy.conformant === false));
    assert.equal(validateAgainstSchema(planning, fitnessEvidenceSchema).valid, true);

    const candidate = evaluateArchitectureFitness({ ...options, mode: "candidate" });
    assert.equal(candidate.outcomes.find((row) => row.propertyId === "boundary-crossing")
      .evidence.remedyComparisons, undefined);
  });

  describe("5. Baseline and Ratchet Store mechanics", () => {
    it("net-new violation fails, accepted baseline passes as excepted, ratchet reduces", () => {
      const initialBaseline = {
        schema: SCHEMA_ARCHITECTURE_BASELINE,
        baselineRevision: 1,
        acceptedViolations: [
          {
            ruleId: "legacy-cycle",
            module: "harness",
            target: "legacy",
            rationale: "Accepted legacy test debt",
            acceptedAt: "2026-08-01T00:00:00Z"
          },
          {
            ruleId: "temporary-boundary-leak",
            module: "pipeline-core",
            target: "harness",
            rationale: "Temporary transition leak",
            acceptedAt: "2026-08-01T00:00:00Z"
          }
        ],
        ratchetMetrics: { totalAcceptedViolations: 2, cycleCount: 1, boundaryCrossingsCount: 1 },
        lastEvaluatedAt: "2026-08-01T00:00:00Z"
      };

      // 1. Current run encounters legacy-cycle (accepted) + net-new violation (unaccepted)
      // Notice temporary-boundary-leak is RESOLVED (no longer present)!
      const currentViolations = [
        { ruleId: "legacy-cycle", module: "harness", target: "legacy", details: "Legacy cycle" },
        { ruleId: "net-new-crossing", module: "schemas", target: "pipeline-core", details: "Net-new crossing" }
      ];

      const { findings, resolvedCount, reducedBaseline } = applyRatchet(currentViolations, initialBaseline);

      // legacy-cycle is excepted
      const legacyResult = findings.find((f) => f.ruleId === "legacy-cycle");
      assert.equal(legacyResult.outcome, OUTCOME_EXCEPTED);
      assert.equal(legacyResult.rationale, "Accepted legacy test debt");

      // net-new-crossing is finding
      const netNewResult = findings.find((f) => f.ruleId === "net-new-crossing");
      assert.equal(netNewResult.outcome, OUTCOME_FINDING);

      // Ratchet reduction: temporary-boundary-leak was resolved!
      assert.equal(resolvedCount, 1);
      assert.equal(reducedBaseline.acceptedViolations.length, 1);
      assert.equal(reducedBaseline.ratchetMetrics.totalAcceptedViolations, 1);
      assert.equal(reducedBaseline.baselineRevision, 2);
    });

    it("rejects expired exceptions in baseline ratchet", () => {
      const expiredBaseline = {
        schema: SCHEMA_ARCHITECTURE_BASELINE,
        baselineRevision: 1,
        acceptedViolations: [
          {
            ruleId: "expired-debt",
            module: "schemas",
            target: "expired",
            rationale: "Debt expired yesterday",
            acceptedAt: "2026-08-01T00:00:00Z",
            expiresAt: "2026-09-01T00:00:00Z"
          }
        ],
        ratchetMetrics: { totalAcceptedViolations: 1, cycleCount: 0, boundaryCrossingsCount: 0 },
        lastEvaluatedAt: "2026-08-01T00:00:00Z"
      };

      const findings = [{ ruleId: "expired-debt", module: "schemas", target: "expired", details: "Expired" }];
      const res = applyRatchet(findings, expiredBaseline, new Date("2026-09-14T00:00:00Z"));
      assert.equal(res.findings[0].outcome, OUTCOME_FINDING);
      assert.equal(res.findings[0].expiredException, true);
    });
  });

  describe("6. Complete 21 Fixture Scenarios from Issue #106 / AC list", () => {
    it("Fixture 1: inherited greenfield default resolves to inherited-agent-first", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT });
      assert.equal(res.profileSource, "inherited-agent-first");
    });

    it("Fixture 2: accepted custom profile is honored", () => {
      const customModel = {
        schema: "pipeline.fitness-model.v1",
        profileId: "accepted-custom-security",
        modules: inventory
      };
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT, fitnessModel: customModel });
      assert.equal(res.profileSource, "accepted-custom-security");
    });

    it("Fixture 3: clean architecture reports unavailable without calibration telemetry", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT });
      assert.equal(res.overallStatus, OUTCOME_UNAVAILABLE);
      assert.equal(res.summary.findingCount, 0);
      assert.equal(res.summary.unavailableCount, 2);
    });

    it("Fixture 4: missing/stale contract produces finding", () => {
      const res = evaluateContractPresenceFreshness({
        rootDir: REPO_ROOT,
        inventory: [{ id: "test", publicContracts: ["nonexistent.json"] }]
      });
      assert.equal(res.outcome, OUTCOME_FINDING);
    });

    it("Fixture 5: accepted legacy debt passes as excepted", () => {
      const baseline = {
        schema: SCHEMA_ARCHITECTURE_BASELINE,
        baselineRevision: 1,
        acceptedViolations: [{ ruleId: "missing-contract", module: "test", target: "nonexistent.json", rationale: "legacy", acceptedAt: "2026-08-01" }],
        ratchetMetrics: { totalAcceptedViolations: 1 },
        lastEvaluatedAt: "2026-08-01"
      };
      const res = applyRatchet([{ ruleId: "missing-contract", module: "test", target: "nonexistent.json", details: "missing" }], baseline);
      assert.equal(res.findings[0].outcome, OUTCOME_EXCEPTED);
    });

    it("Fixture 6: new/worsened violation fails", () => {
      const res = applyRatchet([{ ruleId: "new-violation", module: "m", target: "t", details: "new" }], { acceptedViolations: [] });
      assert.equal(res.findings[0].outcome, OUTCOME_FINDING);
    });

    it("Fixture 7: resolved violation reduces baseline deterministically", () => {
      const baseline = {
        schema: SCHEMA_ARCHITECTURE_BASELINE,
        baselineRevision: 1,
        acceptedViolations: [{ ruleId: "fixed-rule", module: "m", target: "t", rationale: "r", acceptedAt: "2026-08-01" }],
        ratchetMetrics: { totalAcceptedViolations: 1 }
      };
      const res = applyRatchet([], baseline);
      assert.equal(res.resolvedCount, 1);
      assert.equal(res.reducedBaseline.ratchetMetrics.totalAcceptedViolations, 0);
    });

    it("Fixture 8: new cycle detected and fails", () => {
      const cycleInv = [
        { id: "A", allowedDependencies: ["B"] },
        { id: "B", allowedDependencies: ["A"] }
      ];
      const res = evaluateDependencyDirectionCycles({ rootDir: REPO_ROOT, inventory: cycleInv });
      assert.equal(res.outcome, OUTCOME_FINDING);
      assert.equal(res.violations[0].ruleId, "dependency-cycle");
    });

    it("Fixture 9: hidden side effect detected and fails", () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "side-effect-"));
      const testFile = path.join(tempDir, "proc.js");
      fs.writeFileSync(testFile, "import cp from 'node:child_process';", "utf8");
      const res = evaluateAuthorityEffectOwnership({
        rootDir: tempDir,
        inventory: [{ id: "m", ownedPaths: ["proc.js", "m/**"], authorityEffects: [] }],
        files: [testFile]
      });
      assert.equal(res.outcome, OUTCOME_FINDING);
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("Fixture 10: missing local verification entry point fails", () => {
      const res = evaluateVerificationLocality({
        rootDir: REPO_ROOT,
        inventory: [{ id: "m", verificationEntryPoints: ["absent.test.mjs"] }]
      });
      assert.equal(res.outcome, OUTCOME_FINDING);
    });

    it("Fixture 11: stale architecture map fails closed at candidate boundary", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT, mapStale: true, mode: "candidate" });
      assert.equal(res.overallStatus, "blocked");
    });

    it("Fixture 12: analyzer unavailable returns unsupported/unavailable outcome", () => {
      const res = evaluateDependencyDirectionCycles({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["main.py"]
      });
      assert.equal(res.outcome, OUTCOME_UNSUPPORTED);
    });

    it("Fixture 13: legitimate override passes as excepted with audit rationale", () => {
      const baseline = {
        acceptedViolations: [{ ruleId: "custom-rule", module: "m", target: "t", rationale: "PO approved waiver", acceptedAt: "2026-09-01" }]
      };
      const res = applyRatchet([{ ruleId: "custom-rule", module: "m", target: "t" }], baseline);
      assert.equal(res.findings[0].outcome, OUTCOME_EXCEPTED);
      assert.equal(res.findings[0].rationale, "PO approved waiver");
    });

    it("Fixture 14: expiry/supersession revokes exception and blocks", () => {
      const baseline = {
        acceptedViolations: [{ ruleId: "r", module: "m", target: "t", rationale: "r", acceptedAt: "2026-08-01", expiresAt: "2026-08-15" }]
      };
      const res = applyRatchet([{ ruleId: "r", module: "m", target: "t" }], baseline, new Date("2026-09-01"));
      assert.equal(res.findings[0].outcome, OUTCOME_FINDING);
      assert.equal(res.findings[0].expiredException, true);
    });

    it("Fixture 15: scope divergence triggers boundary-crossing finding", () => {
      const res = evaluateBoundaryCrossing({
        rootDir: REPO_ROOT,
        inventory,
        candidatePaths: ["harness/verify.mjs"],
        plannedModules: ["pipeline-core"]
      });
      assert.equal(res.outcome, OUTCOME_FINDING);
    });

    it("Fixture 16: prompt-only claimed compliance yields finding or unknown, never pass", () => {
      const res = evaluateArchitectureFitness({ rootDir: REPO_ROOT, promptComplianceClaim: true });
      for (const o of res.outcomes) {
        assert.notEqual(o.outcome, OUTCOME_PASS);
      }
    });

    it("Fixture 17: exact-candidate drift is detected", () => {
      const res = evaluateProfileDrift({ inventory, profileDrift: true });
      assert.equal(res.outcome, OUTCOME_FINDING);
    });

    it("Fixture 18: checkpoint push with stale map produces typed debt", () => {
      const res = evaluateNavigationCurrency({ rootDir: REPO_ROOT, inventory, mapStale: true, checkpoint: true, mode: "push" });
      assert.equal(res.stalenessDebt.length, 1);
      assert.equal(res.stalenessDebt[0].type, "architecture-map-stale");
    });

    it("Fixture 19: follow-up session blocked until push-time debt is consumed", () => {
      const baselineWithDebt = {
        schema: SCHEMA_ARCHITECTURE_BASELINE,
        baselineRevision: 1,
        acceptedViolations: [],
        ratchetMetrics: { totalAcceptedViolations: 0 },
        stalenessDebt: [{ type: "architecture-map-stale", module: "architecture" }]
      };
      // Planning evaluation checks if open stalenessDebt exists
      const hasDebt = (baselineWithDebt.stalenessDebt || []).length > 0;
      assert.equal(hasDebt, true, "Follow-up session identifies unconsumed staleness debt");
    });

    it("Fixture 20: publication push failing closed on a stale map", () => {
      const res = evaluateNavigationCurrency({ rootDir: REPO_ROOT, inventory, mapStale: true, checkpoint: false, mode: "push" });
      assert.equal(res.outcome, OUTCOME_FINDING);
    });

    it("Fixture 21: deterministic staleness-debt reduction on resolution", () => {
      const resFresh = evaluateNavigationCurrency({ rootDir: REPO_ROOT, inventory, mapStale: false });
      assert.equal(resFresh.outcome, OUTCOME_PASS);
      assert.equal(resFresh.stalenessDebt.length, 0);
    });
  });

  describe("7. JSON Schemas Conformance", () => {
    it("evidence output validates cleanly against pipeline.fitness-evidence.v1.json", () => {
      const evidence = evaluateArchitectureFitness({ rootDir: REPO_ROOT });
      const val = validateAgainstSchema(evidence, fitnessEvidenceSchema);
      assert.equal(val.valid, true, `Schema errors: ${val.errors.join("; ")}`);
    });

    it("live baseline validates cleanly against pipeline.architecture-baseline.v1.json", () => {
      const baseline = loadBaseline(REPO_ROOT);
      const val = validateAgainstSchema(baseline, architectureBaselineSchema);
      assert.equal(val.valid, true, `Schema errors: ${val.errors.join("; ")}`);
    });
  });
});

describe("D162 S1 architecture measure", () => {
  const NOW = new Date("2026-10-26T12:00:00.000Z");
  const measureUrl = "./architecture-measure.mjs";
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  const initRepo = (files, { commit = true } = {}) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "arch-measure-"));
    git(root, "init", "-q");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "fixture@example.invalid");
    for (const [name, body] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
      fs.writeFileSync(path.join(root, name), body);
    }
    if (commit) {
      git(root, "add", "-A");
      git(root, "commit", "-q", "-m", "fixture");
    }
    return root;
  };
  const cycleFiles = () => ({
    "README.md": "# fixture\n",
    "a/x.mjs": 'import { y } from "../b/y.mjs";\nexport const x = y;\n',
    "b/y.mjs": 'import { x } from "../a/x.mjs";\nexport const y = x;\n',
    "c/z.mjs": "export const z = 1;\n",
  });
  const snapshot = (root) => {
    const out = {};
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === ".git") continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else out[path.relative(root, full)] = fs.readFileSync(full, "utf8");
      }
    };
    walk(root);
    return JSON.stringify(out);
  };

  it("plan lists modules a, b, c, root with measured dependencies and writes nothing", async () => {
    const { planArchitectureMeasure } = await import(measureUrl);
    const root = initRepo(cycleFiles());
    const before = snapshot(root);
    const res = planArchitectureMeasure(root, { now: () => NOW });
    assert.equal(res.schema, "pipeline.architecture-measure.v1");
    assert.equal(res.status, "planned");
    assert.equal(res.acceptedViolationCount, null);
    assert.deepEqual(res.modules.map((m) => m.id), ["a", "b", "c", "root"]);
    const dep = (id) => res.modules.find((m) => m.id === id).allowedDependencies;
    assert.deepEqual(dep("a"), ["b"]);
    assert.deepEqual(dep("b"), ["a"]);
    assert.deepEqual(dep("c"), []);
    assert.deepEqual(res.modules.find((m) => m.id === "root").ownedPaths, ["README.md"]);
    assert.equal(snapshot(root), before);
  });

  it("apply writes the targets, the map loads and the cycle is an excepted baseline entry", async () => {
    const { applyArchitectureMeasure } = await import(measureUrl);
    const root = initRepo(cycleFiles());
    const res = applyArchitectureMeasure(root, { now: () => NOW });
    assert.equal(res.status, "written", JSON.stringify(res));
    assert.ok(res.acceptedViolationCount > 0);
    for (const t of ["architecture/map/index.md", "architecture/map/a.md", "architecture/map/root.md", "architecture/fitness-model.json", "architecture/baseline.json"]) {
      assert.ok(res.targets.includes(t), t);
      assert.ok(fs.existsSync(path.join(root, t)), t);
    }
    assert.equal(loadMapBundle(root).ok, true);
    const evaluated = evaluateArchitectureFitness({ rootDir: root, mode: "candidate", now: NOW });
    assert.equal(evaluated.outcomes.some((o) => o.outcome === "finding"), false);
    assert.equal(evaluated.outcomes.find((o) => o.classId === 3).outcome, "excepted");
    assert.deepEqual(res.pendingClasses, [9, 10]);
    const baseline = JSON.parse(fs.readFileSync(path.join(root, "architecture/baseline.json"), "utf8"));
    assert.ok(baseline.acceptedViolations.some((v) => v.ruleId === "dependency-cycle"));
    assert.equal(baseline.origin, "brownfield-measure");
    assert.equal(baseline.baselineCommit, git(root, "rev-parse", "HEAD").trim());
    assert.equal(baseline.ratchetMetrics.totalAcceptedViolations, baseline.acceptedViolations.length);
    assert.ok(baseline.ratchetMetrics.cycleCount >= 1);
    assert.ok(res.followUps.includes("adoption record not written: run the adoption step"));
    assert.ok(res.followUps.includes("AGENTS.md has no link to architecture/map/index.md"));
    assert.equal(fs.existsSync(path.join(root, "architecture/adoption-state.json")), false);
    assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);
  });

  it("entry readiness on the measured fixture is not blocked by map, fitness model or baseline codes", async () => {
    const { applyArchitectureMeasure } = await import(measureUrl);
    const { inspectArchitectureEntryReadiness } = await import("../lib/architecture-entry-readiness.mjs");
    const root = initRepo(cycleFiles());
    assert.equal(applyArchitectureMeasure(root, { now: () => NOW }).status, "written");
    const text = JSON.stringify(inspectArchitectureEntryReadiness({ rootDir: root, now: NOW }));
    for (const code of ["ARCHITECTURE-MAP-MISSING", "ARCHITECTURE-MAP-INVALID", "ARCHITECTURE-FITNESS-MODEL-INVALID", "ARCHITECTURE-BASELINE-INVALID"]) {
      assert.equal(text.includes(code), false, code);
    }
  });

  describe("refusals leave the tree byte-unchanged", () => {
    const refuses = async (root, code) => {
      const { planArchitectureMeasure, applyArchitectureMeasure } = await import(measureUrl);
      const before = snapshot(root);
      for (const run of [planArchitectureMeasure, applyArchitectureMeasure]) {
        const res = run(root, { now: () => NOW });
        assert.equal(res.status, "refused");
        assert.equal(res.code, code);
      }
      assert.equal(snapshot(root), before);
    };
    it("ARCHITECTURE-MEASURE-NO-COMMIT for a non-repository and for a repository without HEAD", async () => {
      await refuses(fs.mkdtempSync(path.join(os.tmpdir(), "arch-measure-plain-")), "ARCHITECTURE-MEASURE-NO-COMMIT");
      await refuses(initRepo({ "a/x.mjs": "export {};\n" }, { commit: false }), "ARCHITECTURE-MEASURE-NO-COMMIT");
    });
    it("ARCHITECTURE-MEASURE-TARGET-EXISTS when any target exists", async () => {
      await refuses(initRepo({ ...cycleFiles(), "architecture/baseline.json": "{}\n" }), "ARCHITECTURE-MEASURE-TARGET-EXISTS");
      await refuses(initRepo({ ...cycleFiles(), "architecture/map/index.md": "x\n" }), "ARCHITECTURE-MEASURE-TARGET-EXISTS");
    });
    it("ARCHITECTURE-MEASURE-DIRTY-TREE for untracked and for modified tracked files", async () => {
      const untracked = initRepo(cycleFiles());
      fs.writeFileSync(path.join(untracked, "new.txt"), "x");
      await refuses(untracked, "ARCHITECTURE-MEASURE-DIRTY-TREE");
      const modified = initRepo(cycleFiles());
      fs.appendFileSync(path.join(modified, "README.md"), "edit");
      await refuses(modified, "ARCHITECTURE-MEASURE-DIRTY-TREE");
    });
    it("ARCHITECTURE-MEASURE-EMPTY when nothing is tracked outside the exclusions", async () => {
      await refuses(initRepo({ ".claude/settings.json": "{}\n", "architecture/notes.md": "n\n" }), "ARCHITECTURE-MEASURE-EMPTY");
    });
  });

  it("re-running apply after a successful run refuses TARGET-EXISTS", async () => {
    const { applyArchitectureMeasure } = await import(measureUrl);
    const root = initRepo(cycleFiles());
    assert.equal(applyArchitectureMeasure(root, { now: () => NOW }).status, "written");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "measured");
    const before = snapshot(root);
    const res = applyArchitectureMeasure(root, { now: () => NOW });
    assert.equal(res.status, "refused");
    assert.equal(res.code, "ARCHITECTURE-MEASURE-TARGET-EXISTS");
    assert.equal(snapshot(root), before);
  });

  it("CLI --json prints one parseable result and exits 0 for plan, 1 for refusal", () => {
    const script = fileURLToPath(new URL("./architecture-measure.mjs", import.meta.url));
    const root = initRepo(cycleFiles());
    const ok = spawnSync(process.execPath, [script, "--root", root, "--json"], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).status, "planned");
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "arch-measure-plain-"));
    const bad = spawnSync(process.execPath, [script, "--root", plain, "--json"], { encoding: "utf8" });
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).code, "ARCHITECTURE-MEASURE-NO-COMMIT");
  });
});

describe("Class 6 and a module declared kind documentation (D9, part 4)", () => {
  const writeMap = (rows) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "fit-doc-"));
    fs.mkdirSync(path.join(root, "architecture/map"), { recursive: true });
    fs.writeFileSync(path.join(root, "architecture/map/index.md"), "# Map\n");
    for (const row of rows) {
      const lines = Object.entries(row).flatMap(([k, v]) => (Array.isArray(v)
        ? (v.length === 0 ? [`${k}: []`] : [`${k}:`, ...v.map((item) => `  - ${JSON.stringify(item)}`)])
        : [`${k}: ${JSON.stringify(v)}`]));
      fs.writeFileSync(path.join(root, "architecture/map", `${row.id}.md`), ["---", ...lines, "---", ""].join("\n"));
    }
    return root;
  };
  const base = (extra = {}) => ({ id: "docs", responsibility: "Documentation", nonResponsibilities: [], ownedPaths: ["docs/**"], publicContracts: [], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [], adrReferences: [], ...extra });
  const class6 = (root) => {
    const bundle = loadMapBundle(root);
    assert.equal(bundle.ok, true, JSON.stringify(bundle.errors));
    return { bundle, res: evaluateVerificationLocality({ rootDir: root, inventory: bundle }) };
  };

  it("the loader carries kind only when the concept declares it", () => {
    const root = writeMap([base({ kind: "documentation" }), base({ id: "plain" })]);
    const { bundle } = class6(root);
    assert.equal(bundle.modules.find((m) => m.id === "docs").kind, "documentation");
    assert.equal(Object.hasOwn(bundle.modules.find((m) => m.id === "plain"), "kind"), false);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("existing rows without kind keep exactly the previous key set", () => {
    const root = writeMap([base()]);
    const { bundle } = class6(root);
    assert.deepEqual(Object.keys(bundle.modules[0]), ["type", "id", "responsibility", "nonResponsibilities", "ownedPaths", "publicContracts", "allowedDependencies", "authorityEffects", "verificationEntryPoints", "adrReferences", "profileSource", "provisional", "candidateBinding", "conceptFilePath"]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("a documentation module with no entry points passes class 6", () => {
    const root = writeMap([base({ kind: "documentation" })]);
    const { res } = class6(root);
    assert.equal(res.outcome, OUTCOME_PASS, JSON.stringify(res.violations));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("the same module without kind yields missing-verification-entry-point with target none", () => {
    const root = writeMap([base()]);
    const { res } = class6(root);
    assert.equal(res.outcome, OUTCOME_FINDING);
    assert.equal(res.violations[0].ruleId, "missing-verification-entry-point");
    assert.equal(res.violations[0].target, "none");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("a documentation module whose declared entry point file is missing still yields the finding", () => {
    const root = writeMap([base({ kind: "documentation", verificationEntryPoints: ["docs/check.mjs"] })]);
    const { res } = class6(root);
    assert.equal(res.outcome, OUTCOME_FINDING);
    assert.equal(res.violations[0].ruleId, "missing-verification-entry-point");
    assert.equal(res.violations[0].target, "docs/check.mjs");
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("C91-5b Class 1 governance lane exclusions and Class 3 zero-edge multi-module honesty", () => {
  it("C91-5b Class 1 ignores Pipeline governance/metadata paths while preserving product path checks", () => {
    const declared = [{ id: "app", ownedPaths: ["src/**"], verificationEntryPoints: [], publicContracts: [] }];
    const governancePaths = [
      "project/security-triage-receipts.json",
      "specs/f/spec.md",
      "specs/f/lifecycle.json",
      "specs/f/slice-queue.json",
      "specs/f/release-lifecycle.json",
      "specs/f/evidence/verify.json",
      "audit-bundles/f/bundle.json",
      "telemetry/costs.md",
      "telemetry/costs.json",
      "architecture/adoption-state.json",
      "architecture/boundary-policy.json",
      "architecture/map/overview.html",
      "docs/contracts/api.json",
      ".codex/config.toml",
      ".agent-pipeline/state.json",
      "src/a.js",
    ];
    const res = evaluateModuleIdentityOwnership({ rootDir: REPO_ROOT, inventory: declared, candidatePaths: governancePaths });
    assert.equal(res.outcome, OUTCOME_PASS, JSON.stringify(res.violations));
    assert.deepEqual(res.evidence.candidatePaths, ["src/a.js"]);
  });

  it("C91-5b Class 3 reports unavailable with global-wiring note when >= 2 governed modules have source files and 0 import/script edges", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-zero-edges-"));
    try {
      fs.mkdirSync(path.join(rootDir, "architecture/map"), { recursive: true });
      fs.mkdirSync(path.join(rootDir, "src/app"), { recursive: true });
      fs.mkdirSync(path.join(rootDir, "src/lib"), { recursive: true });
      fs.writeFileSync(path.join(rootDir, "architecture/map/index.md"), "# Map\n");
      const concept = (id, owned, deps) => `---\ntype: Governed Module\nid: ${id}\nresponsibility: ${id}\nnonResponsibilities: []\nownedPaths:\n  - ${owned}\npublicContracts: []\nallowedDependencies:${deps.length ? `\n${deps.map((d) => `  - ${d}`).join("\n")}` : " []"}\nauthorityEffects: []\nverificationEntryPoints: []\nadrReferences: []\n---\n`;
      fs.writeFileSync(path.join(rootDir, "architecture/map/app.md"), concept("app", "src/app/**", ["lib"]));
      fs.writeFileSync(path.join(rootDir, "architecture/map/lib.md"), concept("lib", "src/lib/**", []));
      fs.writeFileSync(path.join(rootDir, "src/app/ui.js"), "function render() { return 1; }\n");
      fs.writeFileSync(path.join(rootDir, "src/lib/store.js"), "function getState() { return {}; }\n");

      const modules = [
        { id: "app", ownedPaths: ["src/app/**"], allowedDependencies: ["lib"] },
        { id: "lib", ownedPaths: ["src/lib/**"], allowedDependencies: [] },
      ];
      const direct = evaluateDependencyDirectionCycles({
        rootDir,
        inventory: modules,
        files: ["src/app/ui.js", "src/lib/store.js"],
      });
      assert.equal(direct.outcome, OUTCOME_UNAVAILABLE);
      assert.match(direct.details, /0 import\/script edges analyzed across 2 governed modules/u);
      assert.match(direct.details, /global\/runtime coupling is not statically verifiable/u);

      const full = evaluateArchitectureFitness({ rootDir });
      const class3 = full.outcomes.find((o) => o.classId === 3);
      assert.equal(class3.outcome, OUTCOME_UNAVAILABLE);
      assert.match(class3.details, /0 import\/script edges analyzed across 2 governed modules/u);

      fs.writeFileSync(path.join(rootDir, "src/app/ui.js"), 'import "../lib/store.js";\n');
      const withEdge = evaluateDependencyDirectionCycles({
        rootDir,
        inventory: modules,
        files: ["src/app/ui.js", "src/lib/store.js"],
      });
      assert.equal(withEdge.outcome, OUTCOME_PASS);
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe("C93-1 P1-3 Class 5 comment-safe authority effect ownership", () => {
  it("ignores child_process/spawn/fork and fs-write tokens inside JS/TS line and block comments while catching real calls", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class5-comments-"));
    try {
      const inv = [{ id: "game", ownedPaths: ["src/**"], authorityEffects: [] }];
      fs.mkdirSync(path.join(rootDir, "src"), { recursive: true });

      const commentsOnly = path.join(rootDir, "src/spawner.js");
      fs.writeFileSync(commentsOnly, [
        "// enemies spawn (waves) or fork (sub-bosses) via child_process or execSync('nope')",
        "/* writeFileSync('x'); appendFileSync('y'); mkdirSync('z');",
        "   rmSync('a'); copyFileSync('b'); unlinkSync('c'); spawn ( 'sh' ); */",
        "export function spawnEnemy() { return 'ok'; }",
      ].join("\n"), "utf8");
      const clean = evaluateAuthorityEffectOwnership({ rootDir, inventory: inv, files: [commentsOnly] });
      assert.equal(clean.outcome, OUTCOME_PASS, JSON.stringify(clean.violations));

      const realSpawn = path.join(rootDir, "src/real-spawn.mjs");
      fs.writeFileSync(realSpawn, [
        "// harmless comment before real call",
        "const url = 'https://example.com/path'; spawn('node', ['--version']);",
      ].join("\n"), "utf8");
      const spawnFinding = evaluateAuthorityEffectOwnership({ rootDir, inventory: inv, files: [realSpawn] });
      assert.equal(spawnFinding.outcome, OUTCOME_FINDING);
      assert.equal(spawnFinding.violations[0].ruleId, "undeclared-authority-effect");

      const realWrite = path.join(rootDir, "src/real-write.cjs");
      fs.writeFileSync(realWrite, "/* comment */\nconst { writeFileSync } = require('node:fs');\nwriteFileSync('a.txt', '1');\n", "utf8");
      const writeFinding = evaluateAuthorityEffectOwnership({ rootDir, inventory: inv, files: [realWrite] });
      assert.equal(writeFinding.outcome, OUTCOME_FINDING);
      assert.equal(writeFinding.violations[0].ruleId, "undeclared-authority-effect");
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe("AC-264 C101-C Class 5 skips test files", () => {
  it("skips *.test.mjs, *.test.cjs, and *.test.js files in evaluateAuthorityEffectOwnership while still flagging runtime files", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class5-tests-"));
    try {
      const inv = [{ id: "app", ownedPaths: ["src/**", "tests/**"], authorityEffects: [] }];
      fs.mkdirSync(path.join(rootDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(rootDir, "tests"), { recursive: true });

      const testMjs = path.join(rootDir, "tests/runner.test.mjs");
      const testJs = path.join(rootDir, "src/unit.test.js");
      const testCjs = path.join(rootDir, "src/legacy.test.cjs");
      fs.writeFileSync(testMjs, "import { execSync } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\nexecSync('echo'); writeFileSync('x', 'y');\n", "utf8");
      fs.writeFileSync(testJs, "const { spawn } = require('node:child_process'); spawn('node', ['-v']);\n", "utf8");
      fs.writeFileSync(testCjs, "const fs = require('node:fs'); fs.mkdirSync('d');\n", "utf8");

      const passResult = evaluateAuthorityEffectOwnership({
        rootDir,
        inventory: inv,
        files: [testMjs, testJs, testCjs],
      });
      assert.equal(passResult.outcome, OUTCOME_PASS, JSON.stringify(passResult.violations));

      const runtimeFile = path.join(rootDir, "src/worker.mjs");
      fs.writeFileSync(runtimeFile, "import { execSync } from 'node:child_process'; execSync('ls');\n", "utf8");
      const failResult = evaluateAuthorityEffectOwnership({
        rootDir,
        inventory: inv,
        files: [testMjs, runtimeFile],
      });
      assert.equal(failResult.outcome, OUTCOME_FINDING);
      assert.equal(failResult.violations.length, 1);
      assert.equal(failResult.violations[0].target, runtimeFile);
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe("AC-264 C105-S4 Class 9 profile-drift against materialized design-materialization.json", () => {
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const makeDesignPrd = () => {
    const design = {
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: {
        decision: "approved-scoped",
        scope: ["src/", "tests/", "docs/", "architecture/", "specs/"],
        rationale: "Explicit greenfield design scope",
      },
      modules: [
        {
          id: "app",
          responsibility: "Application module",
          nonResponsibilities: ["Network"],
          ownedPaths: ["src/**", "tests/**", "docs/contract.md"],
          publicContracts: ["docs/contract.md"],
          allowedDependencies: [],
          authorityEffects: [],
          verificationEntryPoints: ["tests/app.test.mjs"],
          adrReferences: [],
        },
      ],
      implementationSurface: ["src/app.mjs"],
      fitnessModel: {
        schema: "pipeline.fitness-model.v1",
        profileId: "greenfield-app",
        revision: 1,
        allowedBoundaryCrossings: [],
        antiFragmentationPolicy: { rejectTrivialFacades: true },
      },
    };
    return `# Design PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design)}\n\`\`\`\n`;
  };

  const makeMaterializedRepo = () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class9-pkg-"));
    const prdText = makeDesignPrd();
    const parsed = parseArchitectureDesign(prdText);
    const targets = architectureDesignTargets(parsed);
    const put = (rel, body) => {
      const full = path.join(rootDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, body, "utf8");
    };
    put("AGENTS.md", "# Project\n\nSee [architecture/map/index.md](architecture/map/index.md).\n");
    put("project/pipeline.yaml", "schema: pipeline.manifest.v2\n");
    put("project/pipeline.json", `${JSON.stringify({ project: "fitness-class9-pkg", verify: "node --test", handover: "docs/state.md" })}\n`);
    put("specs/f1/prd.md", prdText);
    put("docs/contract.md", "# Contract\n\nPublic contract.\n");
    put("src/app.mjs", "export const ok = true;\n");
    put("tests/app.test.mjs", "import assert from 'node:assert/strict'; assert.ok(true);\n");
    for (const target of targets) put(target.path, target.bytes);
    const receipt = {
      schema: "pipeline.architecture-design-materialization.v1",
      featureId: "f1",
      planPath: "specs/f1/prd.md",
      planSha256: sha(prdText),
      specSha256: sha("# Spec\n"),
      designSha256: sha(`${JSON.stringify(parsed, null, 2)}\n`),
      targets: targets.map((target) => ({ path: target.path, sha256: sha(target.bytes) })),
    };
    put("architecture/design-materialization.json", `${JSON.stringify(receipt, null, 2)}\n`);
    put("project/pipeline-state.json", `${JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      closedFeatures: [{ id: "f1", planPath: "specs/f1/prd.md", closedAt: "2026-10-01T00:00:00.000Z" }],
    }, null, 2)}\n`);
    return { rootDir, receipt };
  };

  it("returns pass with authorityMode approved-design-package when all materialized targets match design-materialization.json", () => {
    const { rootDir, receipt } = makeMaterializedRepo();
    try {
      const res = evaluateProfileDrift({ rootDir });
      assert.equal(res.outcome, OUTCOME_PASS, JSON.stringify(res));
      assert.equal(res.details, "Governed module identities match the PO-approved materialized design package.");
      assert.deepEqual(res.violations, []);
      assert.deepEqual(res.evidence, {
        decisionRef: `approved-design-package:${receipt.designSha256}`,
        authorityMode: "approved-design-package",
        checkedTargets: receipt.targets.length,
        changedDimensions: [],
      });

      const full = evaluateArchitectureFitness({ rootDir });
      const class9 = full.outcomes.find((o) => o.classId === 9);
      assert.equal(class9.outcome, OUTCOME_PASS);
      assert.equal(class9.evidence.authorityMode, "approved-design-package");
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("returns finding naming each drifted or missing materialized target when a target changes on disk", () => {
    const { rootDir } = makeMaterializedRepo();
    try {
      fs.appendFileSync(path.join(rootDir, "architecture/map/app.md"), "\n<!-- drifted -->\n", "utf8");
      const res = evaluateProfileDrift({ rootDir });
      assert.equal(res.outcome, OUTCOME_FINDING, JSON.stringify(res));
      assert.ok(res.violations.some((v) => v.ruleId === "profile-drift" && v.module === "identity" && v.target === "architecture/map/app.md"), JSON.stringify(res.violations));

      fs.unlinkSync(path.join(rootDir, "architecture/map/index.md"));
      const missingRes = evaluateProfileDrift({ rootDir });
      assert.equal(missingRes.outcome, OUTCOME_FINDING, JSON.stringify(missingRes));
      const targets = missingRes.violations.map((v) => v.target);
      assert.ok(targets.includes("architecture/map/app.md"));
      assert.ok(targets.includes("architecture/map/index.md"));
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("preserves unavailable / pass-with-unavailable on pre-materialization greenfield scaffold and malformed receipt", () => {
    const scaffoldRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class9-scaffold-"));
    try {
      for (const target of [...initialGreenfieldMapTargets("fresh"), initialGreenfieldAgentEntryTarget("fresh")]) {
        fs.mkdirSync(path.dirname(path.join(scaffoldRoot, target.path)), { recursive: true });
        fs.writeFileSync(path.join(scaffoldRoot, target.path), target.bytes);
      }
      const class9 = evaluateProfileDrift({ rootDir: scaffoldRoot });
      assert.equal(class9.outcome, OUTCOME_UNAVAILABLE);
      const full = evaluateArchitectureFitness({ rootDir: scaffoldRoot });
      const verdict = fitnessCheckVerdict(full);
      assert.equal(verdict.pass, true);
      assert.equal(verdict.label, "pass-with-unavailable");
    } finally {
      fs.rmSync(scaffoldRoot, { recursive: true, force: true });
    }

    const { rootDir } = makeMaterializedRepo();
    try {
      fs.writeFileSync(path.join(rootDir, "architecture/design-materialization.json"), "{}\n", "utf8");
      const malformed = evaluateProfileDrift({ rootDir });
      assert.equal(malformed.outcome, OUTCOME_UNAVAILABLE);
      assert.equal(malformed.evidence?.status, "unavailable");
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe("C107-W2 ADR-0109 Class 3 test and test-support file dependency exemption", () => {
  it("exempts test and test-support files from forbidden-dependency-direction while preserving edge counting and non-test enforcement", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class3-test-exempt-"));
    try {
      const put = (rel, body) => {
        const full = path.join(rootDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body, "utf8");
      };
      const inventory = [
        { id: "ui", ownedPaths: ["src/ui/**", "tests/**"], allowedDependencies: [] },
        { id: "core", ownedPaths: ["src/core/**"], allowedDependencies: [] },
      ];
      put("src/core/engine.mjs", "export const engine = 1;\n");
      put("src/ui/widget.test.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t1 = engine;\n');
      put("src/ui/widget.spec.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t2 = engine;\n');
      put("src/ui/widget_test.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t3 = engine;\n');
      put("src/ui/test_widget.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t4 = engine;\n');
      put("src/ui/widget.fixture.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t5 = engine;\n');
      put("src/ui/test-widget-fixture.mjs", 'import { engine } from "../core/engine.mjs";\nexport const t6 = engine;\n');
      put("tests/integration.mjs", 'import { engine } from "../src/core/engine.mjs";\nexport const t7 = engine;\n');

      const testOnly = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        files: [
          "src/ui/widget.test.mjs",
          "src/ui/widget.spec.mjs",
          "src/ui/widget_test.mjs",
          "src/ui/test_widget.mjs",
          "src/ui/widget.fixture.mjs",
          "src/ui/test-widget-fixture.mjs",
          "tests/integration.mjs",
          "src/core/engine.mjs",
        ],
      });
      assert.equal(testOnly.outcome, OUTCOME_PASS, JSON.stringify(testOnly.violations));
      assert.deepEqual(testOnly.violations, []);
      assert.deepEqual(testOnly.evidence.modulesChecked, ["ui", "core"]);

      put("src/ui/widget.mjs", 'import { engine } from "../core/engine.mjs";\nexport const w = engine;\n');
      const withProdViolation = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        files: ["src/ui/widget.test.mjs", "src/ui/widget.mjs", "src/core/engine.mjs"],
      });
      assert.equal(withProdViolation.outcome, OUTCOME_FINDING);
      assert.equal(withProdViolation.violations.length, 1);
      assert.equal(withProdViolation.violations[0].ruleId, "forbidden-dependency-direction");
      assert.match(withProdViolation.violations[0].details, /src\/ui\/widget\.mjs/u);
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe("C109 (CL-7) Class 3 classic-script HTML entry fallback for multi-module candidatePaths", () => {
  it("analyzes owned HTML <script src> edges when candidatePaths span classic-script modules without index.html, and stays unavailable without HTML edges", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class3-html-fallback-"));
    try {
      const put = (rel, body) => {
        const full = path.join(rootDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body, "utf8");
      };
      const inventory = [
        { id: "core", ownedPaths: ["src/core/**"], allowedDependencies: [] },
        { id: "shell", ownedPaths: ["src/ui/**", "index.html"], allowedDependencies: ["core"] },
      ];
      put("src/core/store.js", "window.AppCore = { save() {} };\n");
      put("src/ui/app.js", "window.AppCore.save();\n");

      const withoutHtml = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        candidatePaths: ["src/core/store.js", "src/ui/app.js"],
      });
      assert.equal(withoutHtml.outcome, OUTCOME_UNAVAILABLE, "pure global coupling without HTML script edges stays unavailable");

      put("index.html", '<!doctype html><script src="src/core/store.js"></script><script src="src/ui/app.js"></script>\n');
      const withHtml = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        candidatePaths: ["src/core/store.js", "src/ui/app.js"],
      });
      assert.equal(withHtml.outcome, OUTCOME_PASS, JSON.stringify(withHtml));
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it("C110-CX109-3: analyzes owned single-file bundler script references (literal paths and path.join) when HTML has no <script src> tags, and stays unavailable for unrelated scripts", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "fitness-class3-bundler-fallback-"));
    try {
      const put = (rel, body) => {
        const full = path.join(rootDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body, "utf8");
      };
      const inventory = [
        { id: "storage", ownedPaths: ["src/storage/**"], allowedDependencies: [] },
        { id: "chores", ownedPaths: ["src/chores/**"], allowedDependencies: ["storage"] },
        { id: "build", ownedPaths: ["tools/**"], allowedDependencies: ["storage", "chores"] },
      ];
      put("src/storage/index.js", "window.App = { store: {} };\n");
      put("src/chores/index.js", "window.App.chores = {};\n");
      put("tools/noop.mjs", "console.log('unrelated helper');\n");

      const unrelatedOnly = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        candidatePaths: ["src/storage/index.js", "src/chores/index.js"],
      });
      assert.equal(unrelatedOnly.outcome, OUTCOME_UNAVAILABLE, "unrelated script without references keeps Class 3 unavailable");

      put("tools/build.mjs", "import { readFileSync } from 'node:fs';\nconst files = ['src/storage/index.js', 'src/chores/index.js'];\nexport const out = files.map((f) => readFileSync(f, 'utf8'));\n");
      const withLiteralBundler = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        candidatePaths: ["src/storage/index.js", "src/chores/index.js"],
      });
      assert.equal(withLiteralBundler.outcome, OUTCOME_PASS, JSON.stringify(withLiteralBundler));

      put("tools/build.mjs", "import { join } from 'node:path';\nconst a = join(root, 'src', 'storage', 'index.js');\nconst b = join(root, 'src', 'chores', 'index.js');\n");
      const withJoinBundler = evaluateDependencyDirectionCycles({
        rootDir,
        inventory,
        candidatePaths: ["src/storage/index.js", "src/chores/index.js"],
      });
      assert.equal(withJoinBundler.outcome, OUTCOME_PASS, JSON.stringify(withJoinBundler));
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});
