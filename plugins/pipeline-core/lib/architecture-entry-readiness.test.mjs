// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { fixtureAdoption } from "../scripts/architecture-adoption-test-fixture.mjs";
import { architectureDesignTargets, parseArchitectureDesign } from "./architecture-design.mjs";

import {
  ARCHITECTURE_ENTRY_SCOPE,
  deriveArchitecturePlanningSurface,
  extractPlanningSurfacePaths,
  greenfieldPendingFitnessAllowance,
  inspectArchitectureEntryReadiness,
  inspectPlanningDecisionApplicability,
  summarizePlanningDecisionApplicability,
} from "./architecture-entry-readiness.mjs";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
// Unrelated entry cases observe a controlled checkpoint history; debt cases supply their own reader.
const clearCheckpointDebt = () => ({ ok: true, debt: [], resolvedDebt: [] });
const readyDisposition = () => ({ ok: true, disposition: "approved-scoped", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" });

function fixture() {
  return mkdtempSync(join(tmpdir(), "architecture-entry-readiness-"));
}

test("missing physical map blocks before any readiness claim and offers only the read-only proposal", () => {
  const root = fixture();
  try {
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: { checkPlanningAdoptionDisposition: readyDisposition } });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "ARCHITECTURE-MAP-MISSING");
    assert.equal(result.nextAction.kind, "collect-input");
    assert.equal(result.nextAction.input.name, "architecture-adoption-disposition");
    assert.equal(result.nextAction.proposalSchema, "pipeline.adoption-proposal.v1");
    assert.equal(existsSync(join(root, "architecture/map/index.md")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("malformed physical map blocks even with an authorized adoption disposition", () => {
  const root = fixture();
  try {
    mkdirSync(join(root, "architecture/map"), { recursive: true });
    writeFileSync(join(root, "architecture/map/index.md"), "# malformed\n", "utf8");
    writeFileSync(join(root, "architecture/map/pipeline-core.md"), "not frontmatter\n", "utf8");
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: { checkPlanningAdoptionDisposition: readyDisposition } });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "ARCHITECTURE-MAP-INVALID");
    assert.match(result.message, /malformed|invalid/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("approved design materialization action wins before an invalid scaffold-map diagnostic", () => {
  const root = fixture();
  let inspections = 0;
  let adoptionReads = 0;
  try {
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: {
      inspectArchitectureDesign: () => {
        inspections += 1;
        return { ok: true, status: "materialization-required", disposition: "approved-scoped", scope: ["architecture/"] };
      },
      checkPlanningAdoptionDisposition: () => { adoptionReads += 1; return { ok: false }; },
    } });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "ARCHITECTURE-MATERIALIZATION-REQUIRED");
    assert.deepEqual(result.nextAction, {
      kind: "command", executable: "node",
      argv: [fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url)), "materialize-architecture"],
      mutation: true, requiresConfirmation: false,
      expected: { schema: "pipeline.architecture-design-materialization.v1", statuses: ["materialized"] },
    });
    assert.equal(inspections, 1, "the approved design inspection is reused for the action");
    assert.equal(adoptionReads, 0, "unmaterialized design does not fall through to a secondary adoption read");
    assert.equal(result.artifacts.map.status, "missing", "the scaffold map is not treated as materialized");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("missing design block preserves its exact PRD action before scaffold-map validation", () => {
  const root = fixture();
  const prdPath = "specs/feature/prd.md";
  try {
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: {
      inspectArchitectureDesign: () => ({ ok: false, status: "design-required",
        code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", prdPath }),
    } });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
    assert.equal(result.nextAction.kind, "architecture-design-required");
    assert.equal(result.nextAction.prdPath, prdPath);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("incomplete greenfield design keeps the PRD authoring action instead of estate adoption", () => {
  const root = fixture();
  const prdPath = "specs/feature/prd.md";
  try {
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: {
      inspectArchitectureDesign: () => ({ ok: false, status: "design-required",
        code: "ARCHITECTURE-DESIGN-SCOPE-MISMATCH", prdPath }),
    } });
    assert.equal(result.nextAction.kind, "architecture-design-required");
    assert.equal(result.nextAction.prdPath, prdPath);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C20 w252 (G20-5): a greenfield estate blocked by foreign entries names them and the materialize repair, never the PRD authoring action", () => {
  const root = fixture();
  const prdPath = "specs/feature/prd.md";
  try {
    mkdirSync(join(root, "architecture/map"), { recursive: true });
    writeFileSync(join(root, "architecture/map/index.md"), "# scaffold\n", "utf8");
    writeFileSync(join(root, "architecture/map/inventory.json"), "{}\n", "utf8");
    writeFileSync(join(root, "architecture/adoption-state.json"), "{}\n", "utf8");
    writeFileSync(join(root, "architecture/map/extra.md"), "x\n", "utf8");
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: {
      inspectArchitectureDesign: () => ({ ok: false, status: "design-required",
        code: "ARCHITECTURE-DESIGN-EXISTING-ESTATE", prdPath }),
    } });
    assert.equal(result.status, "blocked");
    assert.equal(result.nextAction.kind, "repair-required");
    assert.equal(result.nextAction.code, "ARCHITECTURE-DESIGN-EXISTING-ESTATE");
    assert.deepEqual(result.nextAction.entries, ["architecture/adoption-state.json", "architecture/map/extra.md"]);
    assert.match(result.nextAction.guidance, /architecture\/adoption-state\.json/u);
    assert.match(result.nextAction.guidance, /materialize-architecture/u);
    assert.doesNotMatch(result.nextAction.guidance, /architecture\/map\/index\.md,|inventory\.json,/u, "the scaffold files are not listed as foreign");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a materialized map without a project-owned AGENTS pointer has an actionable typed refusal", () => {
  const root = fixture();
  try {
    cpSync(join(repoRoot, "architecture"), join(root, "architecture"), { recursive: true });
    const options = { rootDir: root, deps: { checkPlanningAdoptionDisposition: readyDisposition } };
    const missing = inspectArchitectureEntryReadiness(options);
    assert.equal(missing.status, "blocked");
    assert.equal(missing.code, "ARCHITECTURE-ENTRY-MISSING");
    assert.equal(missing.nextAction.kind, "repair-required");
    assert.equal(missing.nextAction.path, "AGENTS.md");
    writeFileSync(join(root, "AGENTS.md"), "# Existing project instructions\n");
    const stale = inspectArchitectureEntryReadiness(options);
    assert.equal(stale.code, "ARCHITECTURE-ENTRY-MAP-POINTER-MISSING");
    assert.equal(stale.nextAction.kind, "repair-required");
    assert.equal(existsSync(join(root, "AGENTS.md")), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a PO-deferred adoption reports complete fitness observations without enforcing them", () => {
  // Injected surface of established (existing) paths: the real plan surface may name not-yet-created paths, which are net-new and enforced.
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }) },
  });
  // D162: a deferred adoption no longer reads as ready or report-only; it requires the typed migration.
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
  assert.equal(result.artifacts.map.status, "current");
  assert.equal(result.artifacts.fitnessModel.status, "current");
  assert.equal(result.artifacts.baseline.status, "current");
  assert.equal(result.disposition.disposition, "deferred");
});

test("a PO-deferred adoption still enforces fitness for a net-new path and names it", () => {
  const netNew = "plugins/pipeline-core/lib/not-yet-created-net-new-module.mjs";
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs", netNew] },
    deps: {
      readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }),
      evaluateArchitectureFitness: () => ({
        overallStatus: "finding",
        summary: { passCount: 9, findingCount: 1, exceptedCount: 0, unavailableCount: 0, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          { classId: 1, outcome: "finding" },
          ...Array.from({ length: 9 }, (_, index) => ({ classId: index + 2, outcome: "pass" })),
        ],
      }),
    },
  });
  // D162: the net-new ratchet under deferral is retired; a deferred adoption is refused with the migration for any path.
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
});

const D162_MIGRATION_CODE = "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED";
const deferredDisposition = () => ({ ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" });

test("D162 S3: a deferred disposition over a valid map, fitness model and baseline requires migration for an existing path", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: deferredDisposition },
  });
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, D162_MIGRATION_CODE);
  assert.equal(result.nextAction.kind, "migration-required");
  assert.equal(result.nextAction.code, "ARCHITECTURE-ADOPTION-MIGRATION");
  assert.equal(result.nextAction.steps.length, 2, "the map exists, so the measure step is omitted");
  assert.match(result.nextAction.steps[0].script, /architecture-adoption\.mjs$/u);
  assert.ok(result.nextAction.steps[0].args.includes("prepare"));
  assert.ok(result.nextAction.steps[0].args.includes("approved-scoped"));
  assert.ok(result.nextAction.steps[1].args.includes("apply"));
  assert.equal(typeof result.nextAction.guidance, "string");
});

import * as class9Authority from "./architecture-adoption-authority.mjs";

test("D165-S3: the migration prepare arguments carry the legacy scope unioned with the class 9 inputs", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: deferredDisposition },
  });
  const args = result.nextAction.steps[0].args;
  const scopes = args.flatMap((a, i) => (args[i - 1] === "--scope" ? [a] : []));
  for (const required of ["architecture/map", "project/pipeline.json", "pipeline.user.yaml", ARCHITECTURE_ENTRY_SCOPE]) {
    assert.ok(scopes.includes(required), `${required} missing from ${JSON.stringify(scopes)}`);
  }
  assert.deepEqual(scopes, class9Authority.withClass9RequiredScope([ARCHITECTURE_ENTRY_SCOPE]));
});

test("D162 S3: a deferred disposition requires migration for a net-new path as well, not the fitness refusal", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/not-yet-created-net-new-module.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: deferredDisposition },
  });
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, D162_MIGRATION_CODE);
  assert.notEqual(result.code, "ARCHITECTURE-FITNESS-NOT-READY");
});

test("D162 S3: a deferred disposition without architecture/map gets the migration with all three steps, not ARCHITECTURE-MAP-MISSING", () => {
  const root = fixture();
  try {
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: { checkPlanningAdoptionDisposition: deferredDisposition } });
    assert.equal(result.status, "blocked", JSON.stringify(result));
    assert.equal(result.code, D162_MIGRATION_CODE);
    assert.notEqual(result.code, "ARCHITECTURE-MAP-MISSING");
    assert.equal(result.nextAction.steps.length, 3);
    assert.match(result.nextAction.steps[0].script, /architecture-measure\.mjs$/u);
    assert.ok(result.nextAction.steps[0].args.includes("--apply"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D162 S3: an approved-scoped disposition over a measured map with a net-new path in a measured module is not refused with the migration code", () => {
  const root = fixture();
  const sh = (cmd, args) => {
    const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, `${cmd} ${args.join(" ")}: ${r.stderr}${r.stdout}`);
  };
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.mjs"), "export const a = 1;\n");
    writeFileSync(join(root, "README.md"), "# fixture\n");
    sh("git", ["init", "-q"]);
    sh("git", ["add", "."]);
    sh("git", ["-c", "user.name=t", "-c", "user.email=t@invalid", "commit", "-q", "-m", "init"]);
    sh("node", [fileURLToPath(new URL("../scripts/architecture-measure.mjs", import.meta.url)), "--root", root, "--apply"]);
    const result = inspectArchitectureEntryReadiness({
      rootDir: root,
      planningSurface: { planPath: "specs/f/plan.md", paths: ["src/net-new.mjs"] },
      deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: readyDisposition },
    });
    assert.notEqual(result.code, D162_MIGRATION_CODE, JSON.stringify(result));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("checkpoint map debt blocks the next planning boundary even during adoption deferral", () => {
  const debt = { type: "architecture-map-stale", target: "architecture/map/pipeline-core.md",
    contract: "plugins/pipeline-core/scripts/architecture-fitness.mjs" };
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    deps: {
      // D162: the subject is checkpoint debt, not the retired deferral; the disposition is approved-scoped.
      checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "approved-scoped", scope: [ARCHITECTURE_ENTRY_SCOPE] }),
      readCheckpointArchitectureDebt: () => ({ ok: true, debt: [{ stalenessDebt: [debt] }], resolvedDebt: [] }),
    },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "ARCHITECTURE-CHECKPOINT-DEBT-OPEN");
  assert.equal(result.nextAction.kind, "repair-required");
  assert.equal(result.nextAction.path, "architecture/map/");
  assert.equal(result.artifacts.checkpointDebt.openCount, 1);
  assert.deepEqual(result.artifacts.checkpointDebt.targets, [debt.target]);
});

test("a descendant map repair consumes checkpoint debt only after class-7 passes", () => {
  const debt = { type: "architecture-map-stale", target: "architecture/map/pipeline-core.md",
    contract: "plugins/pipeline-core/scripts/architecture-fitness.mjs" };
  const reader = () => ({ ok: true, debt: [], resolvedDebt: [{ stalenessDebt: [debt] }] });
  const common = { rootDir: repoRoot, planningSurface: { planPath: "specs/architecture-entry.md",
    paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] }, deps: {
    // D162: the subject is the descendant map repair, not the retired deferral; the disposition is approved-scoped.
    checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "approved-scoped", scope: [ARCHITECTURE_ENTRY_SCOPE] }),
    // D162: with approved-scoped, class 9 needs a signed record; a passing fitness stub keeps the debt consumption the subject.
    evaluateArchitectureFitness: () => ({ overallStatus: "pass", outcomes: Array.from({ length: 10 }, (_, index) => ({ classId: index + 1, outcome: "pass" })) }),
    readCheckpointArchitectureDebt: reader,
  } };
  const repaired = inspectArchitectureEntryReadiness(common);
  assert.equal(repaired.status, "ready", JSON.stringify(repaired).slice(0, 1500));
  assert.deepEqual(repaired.artifacts.checkpointDebt, { status: "clear", openCount: 0, targets: [] });
  const stillStale = inspectArchitectureEntryReadiness({ ...common, deps: {
    ...common.deps,
    evaluateNavigationCurrency: () => ({ outcome: "finding" }),
  } });
  assert.equal(stillStale.code, "ARCHITECTURE-CHECKPOINT-DEBT-OPEN");
});

test("unreadable checkpoint debt fails closed with a typed repair route", () => {
  const result = inspectArchitectureEntryReadiness({ rootDir: repoRoot, deps: {
    checkPlanningAdoptionDisposition: readyDisposition,
    readCheckpointArchitectureDebt: () => ({ ok: false, debt: [], reason: "fixture unavailable" }),
  } });
  assert.equal(result.code, "ARCHITECTURE-CHECKPOINT-DEBT-UNAVAILABLE");
  assert.equal(result.nextAction.code, "ARCHITECTURE-CHECKPOINT-DEBT-REPAIR");
});
test("approved greenfield design defers missing physical surfaces without fabricating fitness pass", () => {
  const design = { ok: true, status: "materialized", disposition: "approved-scoped",
    scope: ["plugins/", "architecture/"], authority: "approved-design-package",
    pendingPhysicalSurfaces: ["tests/application.test.mjs"],
    planningSurface: { planPath: "specs/feature/prd.md", paths: ["plugins/pipeline-core/lib/architecture-design.mjs"] } };
  let evaluations = 0;
  const options = { rootDir: repoRoot, deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
    inspectArchitectureDesign: () => design,
    evaluateArchitectureFitness: () => { evaluations += 1; throw new Error("not yet executable"); },
  } };
  const deferred = inspectArchitectureEntryReadiness(options);
  assert.equal(deferred.status, "ready", JSON.stringify(deferred));
  assert.equal(deferred.fitness.overallStatus, "deferred");
  assert.equal(deferred.fitness.blockingOverallStatus, "deferred");
  assert.deepEqual(deferred.fitness.pendingPhysicalSurfaces, ["tests/application.test.mjs"]);
  assert.equal(evaluations, 0);
  design.pendingPhysicalSurfaces = [];
  const evaluated = inspectArchitectureEntryReadiness(options);
  assert.equal(evaluated.status, "blocked");
  assert.equal(evaluated.code, "ARCHITECTURE-FITNESS-UNAVAILABLE");
  assert.equal(evaluations, 1);
});

test("calibration-unavailable class 10 is preserved as report-only while other classes decide entry", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "unavailable",
        summary: { passCount: 9, findingCount: 0, exceptedCount: 0, unavailableCount: 1, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          ...Array.from({ length: 9 }, (_, index) => ({ classId: index + 1, outcome: "pass" })),
          { classId: 10, outcome: "unavailable", evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } },
        ],
      }),
    },
  });
  assert.equal(result.status, "ready", JSON.stringify(result));
  assert.equal(result.fitness.overallStatus, "unavailable");
  assert.equal(result.fitness.blockingOverallStatus, "pass");
  assert.equal(result.fitness.reportOnly.length, 1);
});

// Candidate 17 (Toolbox, ARCHITECTURE-FITNESS-NOT-READY): the refusal names the blocking classes and answers with a repair action instead of
// an unanswerable adoption-disposition prompt.
test("a blocked planning fitness names the blocking classes and does not ask for an adoption disposition", () => {
  const surfacePaths = ["package.json", "app/api/indexnow/route.ts"];
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/security-deps.md", paths: surfacePaths },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "blocked",
        summary: { passCount: 7, findingCount: 1, exceptedCount: 0, unavailableCount: 2, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          ...Array.from({ length: 6 }, (_, index) => ({ classId: index + 1, outcome: "pass" })),
          { classId: 7, propertyId: "module-boundaries", outcome: "finding", violations: ["app/api/indexnow/route.ts imports outside its module"] },
          { classId: 8, outcome: "pass" },
          { classId: 9, outcome: "pass" },
          { classId: 10, outcome: "unavailable", evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } },
        ],
      }),
    },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "ARCHITECTURE-FITNESS-NOT-READY");
  assert.deepEqual(result.fitness.blockingOutcomes.map((outcome) => outcome.classId), [7], "the report-only class 10 is not listed");
  assert.match(result.message, /class 7 \(module-boundaries\) finding: app\/api\/indexnow\/route\.ts imports outside its module/u);
  assert.equal(result.nextAction.kind, "repair-required");
  assert.equal(result.nextAction.code, "ARCHITECTURE-FITNESS-REPAIR");
  assert.deepEqual(result.nextAction.planningSurfacePaths, surfacePaths);
  assert.equal(result.nextAction.input, undefined, "no unanswerable collect-input");
  assert.equal(result.nextAction.kind === "collect-input", false);
});

// Candidate 17 (intake 1m): a profile-drift block says in words that it is a repository state and names the renewal route.
test("a blocking profile-drift outcome (class 9) names the adoption renewal in the refusal", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/security-deps.md", paths: ["package.json"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "blocked",
        summary: { passCount: 9, findingCount: 1, exceptedCount: 0, unavailableCount: 0, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          ...Array.from({ length: 8 }, (_, index) => ({ classId: index + 1, outcome: "pass" })),
          { classId: 9, propertyId: "profile-drift", outcome: "finding", violations: ["accepted snapshot differs from the current profile"] },
          { classId: 10, outcome: "pass" },
        ],
      }),
    },
  });
  assert.equal(result.code, "ARCHITECTURE-FITNESS-NOT-READY");
  assert.match(result.message, /class 9 \(profile-drift\) finding: accepted snapshot differs from the current profile; profile drift is a state of this repository, not of the PRD/u);
  assert.match(result.message, /architecture-adoption\.mjs status --root <root>/u);
  assert.match(result.message, /architecture-adoption\.mjs prepare and apply/u);
  assert.equal(result.nextAction.kind, "repair-required");
});

test("a blocking class other than 9 does not carry the profile-drift repair", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/security-deps.md", paths: ["package.json"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "blocked",
        summary: { passCount: 9, findingCount: 1, exceptedCount: 0, unavailableCount: 0, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          ...Array.from({ length: 6 }, (_, index) => ({ classId: index + 1, outcome: "pass" })),
          { classId: 7, propertyId: "module-boundaries", outcome: "finding", violations: ["x"] },
          { classId: 8, outcome: "pass" }, { classId: 9, outcome: "pass" }, { classId: 10, outcome: "pass" },
        ],
      }),
    },
  });
  assert.doesNotMatch(result.message, /profile drift/u);
});

test("malformed or incomplete fitness outcomes fail closed", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({ overallStatus: "excepted", outcomes: [{ classId: 1, outcome: "excepted" }] }),
    },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "ARCHITECTURE-FITNESS-UNAVAILABLE");
});

test("real signed approved-scoped adoption reaches the physical readiness gate", () => {
  const root = fixture();
  try {
    cpSync(join(repoRoot, "architecture"), join(root, "architecture"), { recursive: true });
    cpSync(join(repoRoot, "AGENTS.md"), join(root, "AGENTS.md"));
    cpSync(join(repoRoot, "backlog"), join(root, "backlog"), { recursive: true });
    cpSync(join(repoRoot, "docs/adr"), join(root, "docs/adr"), { recursive: true });
    for (const relative of ["docs/operating-model.md", "policies/model-policy.md",
      "roles/elephant.md", "roles/goldfish.md", "guardrails/token-budget.md"]) {
      mkdirSync(dirname(join(root, relative)), { recursive: true });
      cpSync(join(repoRoot, relative), join(root, relative));
    }
    cpSync(join(repoRoot, "harness"), join(root, "harness"), { recursive: true });
    cpSync(join(repoRoot, "plugins/pipeline-core"), join(root, "plugins/pipeline-core"), { recursive: true });
    cpSync(join(repoRoot, "schemas"), join(root, "schemas"), { recursive: true });
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "plugins/pipeline-core/architecture-entry-plan.md"), "Implement plugins/pipeline-core/lib/architecture-entry-readiness.mjs\n", "utf8");
    writeFileSync(join(root, "project/pipeline.json"), JSON.stringify({ schema: "pipeline.project.v1", verify: "node --test" }) + "\n", "utf8");
    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({ activeFeature: { planPath: "plugins/pipeline-core/architecture-entry-plan.md" } }) + "\n", "utf8");
    fixtureAdoption({ rootDir: root, decision: "approved-scoped", scope: ["plugins/pipeline-core/", "architecture/map/", "project/pipeline.json", "pipeline.user.yaml"], rationale: "fixture architecture entry" });
    const result = inspectArchitectureEntryReadiness({ rootDir: root });
    assert.equal(result.status, "ready", JSON.stringify(result));
    assert.equal(result.disposition.ok, true, JSON.stringify(result));
    assert.equal(result.artifacts.map.status, "current");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("symlinked physical fitness artifacts fail closed", () => {
  const root = fixture();
  try {
    cpSync(join(repoRoot, "architecture"), join(root, "architecture"), { recursive: true });
    rmSync(join(root, "architecture/baseline.json"));
    symlinkSync(join(repoRoot, "architecture/baseline.json"), join(root, "architecture/baseline.json"));
    const result = inspectArchitectureEntryReadiness({ rootDir: root, deps: { checkPlanningAdoptionDisposition: readyDisposition } });
    assert.equal(result.code, "ARCHITECTURE-BASELINE-INVALID");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("unresolved adoption authority remains blocked even when the physical bundle is current", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    deps: {
      checkPlanningAdoptionDisposition: () => ({ ok: false, disposition: "adoption-required", error: "unsigned or missing authority" }),
    },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-DISPOSITION-REQUIRED");
  assert.equal(result.nextAction.kind, "collect-input");
});

test("planning decisions are projected only for owned task modules", () => {
  const calls = [];
  const result = inspectPlanningDecisionApplicability(repoRoot,
    { paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs",
      "harness/scripts/verify.mjs", "docs/unowned-note.md"] },
    new Date("2026-09-26T00:00:00.000Z"), {
      inspectDecisions: (input) => {
        calls.push(input);
        return { area: input.area, status: "advisory", decisions: [],
          findings: [{ code: "legacy-decision-without-sidecar" }] };
      },
    });
  assert.deepEqual(calls.map((item) => item.area), ["harness", "pipeline-core-lib"]);
  assert.deepEqual(result.unresolvedPaths, ["docs/unowned-note.md"]);
  assert.equal(result.status, "advisory");
  assert.deepEqual(summarizePlanningDecisionApplicability(result), {
    schema: "pipeline.architecture-planning-decisions.v1",
    status: "advisory",
    areas: [
      { area: "harness", status: "advisory", decisions: [], findingCount: 1 },
      { area: "pipeline-core-lib", status: "advisory", decisions: [], findingCount: 1 },
    ],
    unresolvedPaths: ["docs/unowned-note.md"],
  });
});

test("a deferred architecture decision remains visible without changing lifecycle readiness", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md",
      paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "deferred",
        scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }),
      inspectDecisions: ({ area }) => ({ area, status: "blocked",
        code: "ARCH-DECISION-EFFECTIVE-UNRESOLVED", decisions: [], findings: [] }),
    },
  });
  // D162: a deferred adoption is no longer ready; it is refused with the typed migration.
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
});

test("a blocked architecture decision names its finding in the repair guidance", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md",
      paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "adopted", scope: [ARCHITECTURE_ENTRY_SCOPE] }),
      inspectDecisions: ({ area }) => ({ area, status: "blocked", code: "ARCH-DECISION-EFFECTIVE-UNRESOLVED", decisions: [],
        findings: [{ code: "aggregate-design-authority-unverified", path: "project/aggregate-design-architecture-references" }] }),
    },
  });
  assert.equal(result.code, "ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED", JSON.stringify(result));
  assert.match(result.nextAction.guidance, /Blocking: [^.]*aggregate-design-authority-unverified \(project\/aggregate-design-architecture-references\)/u);
});

test("an unavailable optional decision clock remains diagnostic", () => {
  const result = inspectPlanningDecisionApplicability(repoRoot,
    { paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    new Date(Number.NaN));
  assert.equal(result.status, "unavailable");
  assert.equal(result.code, "ARCH-DECISION-CLOCK-UNAVAILABLE");
});

test("D165-D1 (e) planningFitnessBlockingStatus returns the projection inspectArchitectureEntryReadiness uses", async () => {
  const { planningFitnessBlockingStatus } = await import("./architecture-entry-readiness.mjs");
  assert.equal(typeof planningFitnessBlockingStatus, "function");
  const names = ["module-identity-ownership", "contract-presence-freshness", "dependency-direction-cycles", "boundary-crossing",
    "authority-effect-ownership", "verification-locality", "navigation-currency", "parallel-overlap", "profile-drift", "calibrated-friction-thresholds"];
  const outcomes = names.map((propertyId, index) => ({ classId: index + 1, propertyId, outcome: "pass", violations: [] }));
  outcomes[9] = { classId: 10, propertyId: names[9], outcome: "unavailable", violations: [],
    evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } };
  const fitness = { overallStatus: "unavailable", outcomes, summary: {} };
  const projection = planningFitnessBlockingStatus(fitness);
  assert.equal(projection.malformed, false);
  assert.equal(projection.blockingOverallStatus, "pass");
  assert.deepEqual(projection.reportOnly, [outcomes[9]]);
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/architecture-entry.md", paths: ["plugins/pipeline-core/lib/architecture-entry-readiness.mjs"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt, checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => fitness,
      inspectDecisions: ({ area }) => ({ area, status: "advisory", decisions: [], findings: [] }) },
  });
  assert.equal(result.status, "ready", JSON.stringify(result));
  assert.equal(result.fitness.blockingOverallStatus, projection.blockingOverallStatus);
  assert.deepEqual(result.fitness.reportOnly, projection.reportOnly);
  assert.equal(planningFitnessBlockingStatus({ outcomes: outcomes.slice(0, 9) }).malformed, true);
});

// ---- greenfieldPendingFitnessAllowance: pure decision, pure inputs (ALF-H1-PF20-PENDING-FITNESS-ALLOWANCE) ----
const PF_IMPLEMENTATION = "src/app.mjs";
const PF_ENTRY = "tests/app.test.mjs";
const PF_CONTRACT = "docs/contract.md";
const PF_CLASSES = [[1, "module-identity-ownership"], [2, "contract-presence-freshness"], [3, "dependency-direction-cycles"],
  [4, "boundary-crossing"], [5, "authority-effect-ownership"], [6, "verification-locality"], [7, "navigation-currency"],
  [8, "parallel-overlap"], [9, "profile-drift"], [10, "calibrated-friction-thresholds"]];
const pfViolation = (ruleId, target) => ({ ruleId, module: "application", target, details: "fixture" });
const pfFinding = (classId, ...violations) => ({ classId, propertyId: PF_CLASSES[classId - 1][1], outcome: "finding", violations });
// The two unavailable shapes the real planning evaluator produces for a design-package greenfield tree.
const pfProfileUnavailable = { classId: 9, propertyId: "profile-drift", outcome: "unavailable", violations: [],
  details: "Valid approved-scoped authority is unavailable", evidence: { status: "unavailable" } };
const pfCalibrationUnavailable = { classId: 10, propertyId: "calibrated-friction-thresholds", outcome: "unavailable", violations: [],
  evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } };
function pfFitness(...overrides) {
  const rows = PF_CLASSES.map(([classId, propertyId]) => ({ classId, propertyId, outcome: "pass", violations: [] }));
  for (const row of [pfProfileUnavailable, pfCalibrationUnavailable, ...overrides]) rows[row.classId - 1] = row;
  return { overallStatus: overrides.some((row) => row.outcome === "finding") ? "blocked" : "unavailable", outcomes: rows };
}
function pfReadiness(fitnessOverride = {}, topOverride = {}) {
  return { status: "ready", code: null, fitness: { overallStatus: "deferred", blockingOverallStatus: "deferred",
    source: "approved-design-package", planningSurface: { planPath: "specs/f/prd.md", paths: [PF_IMPLEMENTATION] },
    pendingPhysicalSurfaces: [PF_IMPLEMENTATION, PF_ENTRY], ...fitnessOverride }, ...topOverride };
}
const pfDecide = (readiness, fitness) => greenfieldPendingFitnessAllowance({ readiness, fitness });
const pfDeny = (code) => ({ allowed: false, code });

test("pending allowance: a missing planned verification entry point that readiness lists as pending is allowed", () => {
  const result = pfDecide(pfReadiness(), pfFitness(pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY))));
  assert.deepEqual(result, { allowed: true, code: "PENDING-FITNESS-ALLOWED", pendingPhysicalSurfaces: [PF_IMPLEMENTATION, PF_ENTRY] });
});

test("pending allowance: missing, empty and stale-empty declared surfaces across classes 2 and 6 are allowed when all pending", () => {
  const readiness = pfReadiness({ pendingPhysicalSurfaces: [PF_CONTRACT, PF_ENTRY, "tests/b.test.mjs"] });
  const fitness = pfFitness(
    pfFinding(2, pfViolation("missing-contract", PF_CONTRACT)),
    pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY), pfViolation("empty-verification-entry-point", "tests/b.test.mjs")),
  );
  assert.equal(pfDecide(readiness, fitness).allowed, true);
  const stale = pfFitness(pfFinding(2, pfViolation("stale-contract", PF_CONTRACT)));
  assert.equal(pfDecide(readiness, stale).allowed, true);
});

test("pending allowance: no pending-class finding at all is allowed when readiness already approved the deferral", () => {
  const result = pfDecide(pfReadiness(), pfFitness());
  assert.equal(result.allowed, true);
  assert.deepEqual(result.pendingPhysicalSurfaces, [PF_IMPLEMENTATION, PF_ENTRY]);
});

test("pending allowance: the returned pending list is a copy, and no input is mutated", () => {
  const readiness = pfReadiness();
  const fitness = pfFitness(pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY)));
  const before = JSON.stringify({ readiness, fitness });
  const result = pfDecide(readiness, fitness);
  assert.notEqual(result.pendingPhysicalSurfaces, readiness.fitness.pendingPhysicalSurfaces);
  assert.equal(JSON.stringify({ readiness, fitness }), before);
});

test("pending allowance: readiness that is not ready, not a design package, or not deferred is denied with its own code", () => {
  const fitness = pfFitness(pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY)));
  assert.deepEqual(pfDecide(pfReadiness({}, { status: "blocked" }), fitness), pfDeny("PENDING-FITNESS-READINESS-NOT-READY"));
  assert.deepEqual(pfDecide(pfReadiness({ source: undefined }), fitness), pfDeny("PENDING-FITNESS-NOT-DESIGN-PACKAGE"));
  assert.deepEqual(pfDecide(pfReadiness({ source: "adoption-deferral" }), fitness), pfDeny("PENDING-FITNESS-NOT-DESIGN-PACKAGE"));
  for (const overallStatus of ["pass", "blocked", "unavailable", undefined]) {
    assert.deepEqual(pfDecide(pfReadiness({ overallStatus }), fitness), pfDeny("PENDING-FITNESS-NOT-DEFERRED"), String(overallStatus));
  }
});

test("pending allowance: an empty pending set denies even when the evaluator reports a missing entry point", () => {
  const fitness = pfFitness(pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY)));
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: [] }), fitness), pfDeny("PENDING-FITNESS-NO-PENDING-SURFACES"));
});

test("pending allowance: a finding of any other class denies, including classes whose id and property do not agree", () => {
  const entry = pfViolation("missing-verification-entry-point", PF_ENTRY);
  for (const classId of [1, 3, 4, 5, 8, 9, 10]) {
    assert.deepEqual(pfDecide(pfReadiness(), pfFitness(pfFinding(6, entry), pfFinding(classId, pfViolation("x", PF_ENTRY)))),
      pfDeny("PENDING-FITNESS-OTHER-CLASS"), `class ${classId}`);
  }
  const mismatched = { classId: 6, propertyId: "contract-presence-freshness", outcome: "finding", violations: [entry] };
  assert.deepEqual(pfDecide(pfReadiness(), pfFitness(mismatched)), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
});

test("pending allowance: only the two known report-only unavailable shapes are tolerated; any other non-pass outcome denies", () => {
  const readiness = pfReadiness();
  const other = (row) => pfDecide(readiness, pfFitness(row));
  assert.deepEqual(other({ ...pfProfileUnavailable, details: "Governed profile unreadable" }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
  assert.deepEqual(other({ ...pfCalibrationUnavailable, evidence: { status: "unavailable", required: ["measured-calibration"] } }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
  assert.deepEqual(other({ classId: 3, propertyId: "dependency-direction-cycles", outcome: "unsupported", violations: [] }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
  assert.deepEqual(other({ classId: 5, propertyId: "authority-effect-ownership", outcome: "unknown", violations: [] }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
  assert.deepEqual(other({ classId: 6, propertyId: "verification-locality", outcome: "excepted", violations: [pfViolation("missing-verification-entry-point", PF_ENTRY)] }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
  assert.deepEqual(other({ classId: 2, propertyId: "contract-presence-freshness", outcome: "unavailable", violations: [] }), pfDeny("PENDING-FITNESS-OTHER-CLASS"));
});

test("pending allowance: a violation target outside the pending set denies, including the zero-entry-point sentinel", () => {
  const readiness = pfReadiness();
  const finding = (...violations) => pfFitness(pfFinding(6, ...violations));
  assert.deepEqual(pfDecide(readiness, finding(pfViolation("missing-verification-entry-point", "tests/other.test.mjs"))), pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"));
  assert.deepEqual(pfDecide(readiness, finding(pfViolation("missing-verification-entry-point", "none"))), pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"));
  assert.deepEqual(pfDecide(readiness, finding(pfViolation("missing-verification-entry-point", PF_ENTRY), pfViolation("missing-verification-entry-point", "tests/other.test.mjs"))),
    pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"), "one covered and one uncovered violation");
  assert.deepEqual(pfDecide(readiness, finding()), pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"), "a finding that names no target cannot be matched");
  assert.deepEqual(pfDecide(readiness, finding({ ruleId: "missing-verification-entry-point", module: "application" })), pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"));
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: [PF_IMPLEMENTATION] }), pfFitness(pfFinding(2, pfViolation("missing-contract", PF_CONTRACT)))),
    pfDeny("PENDING-FITNESS-TARGET-NOT-PENDING"));
});

test("pending allowance: a defect that is not absence (unreadable surface) denies even on a pending target", () => {
  assert.deepEqual(pfDecide(pfReadiness(), pfFitness(pfFinding(6, pfViolation("unreadable-verification-entry-point", PF_ENTRY)))), pfDeny("PENDING-FITNESS-UNEXPECTED-RULE"));
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: [PF_CONTRACT] }), pfFitness(pfFinding(2, pfViolation("unreadable-contract", PF_CONTRACT)))), pfDeny("PENDING-FITNESS-UNEXPECTED-RULE"));
});

test("pending allowance: a navigation-currency finding is never allowed, because its violation names no stale contract", () => {
  const entry = pfViolation("missing-verification-entry-point", PF_ENTRY);
  const stale = pfFinding(7, { ruleId: "architecture-map-stale", module: "architecture", target: "architecture/map", details: "Navigation map stale" });
  assert.deepEqual(pfDecide(pfReadiness(), pfFitness(pfFinding(6, entry), stale)), pfDeny("PENDING-FITNESS-NAVIGATION-UNPROVEN"));
  const missingIndex = pfFinding(7, { ruleId: "missing-navigation-index", module: "architecture", target: "/x/architecture/map/index.md" });
  assert.deepEqual(pfDecide(pfReadiness(), pfFitness(missingIndex)), pfDeny("PENDING-FITNESS-NAVIGATION-UNPROVEN"));
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: ["architecture/map", PF_ENTRY] }), pfFitness(stale)),
    pfDeny("PENDING-FITNESS-NAVIGATION-UNPROVEN"), "a pending set that happens to contain the constant map target does not prove the contract");
});

test("pending allowance: malformed input is denied as malformed and never throws", () => {
  const good = pfFitness(pfFinding(6, pfViolation("missing-verification-entry-point", PF_ENTRY)));
  const malformed = pfDeny("PENDING-FITNESS-INPUT-MALFORMED");
  for (const input of [undefined, null, 7, "x", [], {}, { readiness: pfReadiness() }, { fitness: good }]) {
    assert.deepEqual(greenfieldPendingFitnessAllowance(input), malformed, JSON.stringify(input));
  }
  assert.deepEqual(pfDecide(null, good), malformed);
  assert.deepEqual(pfDecide({ status: "ready" }, good), malformed, "readiness without a fitness object");
  assert.deepEqual(pfDecide(pfReadiness(), null), malformed);
  assert.deepEqual(pfDecide(pfReadiness(), { outcomes: "nope" }), malformed);
  assert.deepEqual(pfDecide(pfReadiness(), { outcomes: [null] }), malformed);
  assert.deepEqual(pfDecide(pfReadiness(), { outcomes: [{ classId: 6, outcome: "finding", violations: [] }] }), malformed, "no propertyId");
  assert.deepEqual(pfDecide(pfReadiness(), { outcomes: [{ classId: 6, propertyId: "verification-locality", outcome: "finding", violations: "x" }] }), malformed);
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: "tests/x" }), good), malformed);
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: [PF_ENTRY, 7] }), good), malformed);
  assert.deepEqual(pfDecide(pfReadiness({ pendingPhysicalSurfaces: [PF_ENTRY, ""] }), good), malformed);
  const hostile = { get status() { throw new Error("hostile getter"); } };
  assert.deepEqual(pfDecide(hostile, good), malformed);
  assert.deepEqual(pfDecide(pfReadiness(), { get outcomes() { throw new Error("hostile getter"); } }), malformed);
});

test("C44: deriveArchitecturePlanningSurface discovers custom case-sensitive module roots from fitness-model and adoption-state (e.g. Source/, Tools/, Content/)", () => {
  const root = fixture();
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "architecture"), { recursive: true });
    mkdirSync(join(root, "specs/custom-skin"), { recursive: true });
    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "custom-skin", planPath: "specs/custom-skin/prd.md", phase: "design" },
    }));
    writeFileSync(join(root, "architecture/fitness-model.json"), JSON.stringify({
      schema: "pipeline.fitness-model.v1",
      profileId: "default",
      revision: 1,
      modules: [
        { id: "tools", ownedPaths: ["Tools/"], publicContracts: ["Tools/gen-char/gen_char.py"], verificationEntryPoints: [] },
        { id: "content", ownedPaths: ["Content/"], publicContracts: [], verificationEntryPoints: [] },
      ],
      allowedBoundaryCrossings: [],
      antiFragmentationPolicy: {},
    }));
    writeFileSync(join(root, "architecture/adoption-state.json"), JSON.stringify({
      schema: "pipeline.adoption-state.v1",
      state: "approved-scoped",
      scope: ["Source", "Tools", "Content", "Documentation"],
    }));
    writeFileSync(join(root, "specs/custom-skin/prd.md"), [
      "# PRD: Character Skin",
      "- Generator: `Tools/gen-char/gen_char.py` and `Tools/gen-char/assemble_char.py`",
      "- Config: `Tools/gen-char/characters/character.json`",
      "- Asset: `Content/Characters/Hero/Hero.uasset`",
      "- Native code: `Source/Game/CharacterSkin.cpp`",
      "- Prose noise that must not match: and/or, UnknownRoot/ignored.txt, https://example.com/path",
    ].join("\n"));

    const surface = deriveArchitecturePlanningSurface(root);
    assert.ok(surface !== null, "custom module roots must produce a non-null planning surface");
    assert.deepEqual(surface.paths, [
      "Content/Characters/Hero/Hero.uasset",
      "Source/Game/CharacterSkin.cpp",
      "Tools/gen-char/assemble_char.py",
      "Tools/gen-char/characters/character.json",
      "Tools/gen-char/gen_char.py",
    ]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W1-F2 (B14): a path-looking token in PRD prose (architecture/adoption-state.json in a sentence) became a fitness path and blocked submit-plan.
function surfaceRoot() {
  const root = fixture();
  mkdirSync(join(root, "architecture"), { recursive: true });
  writeFileSync(join(root, "architecture/adoption-state.json"), JSON.stringify({ schema: "pipeline.adoption-state.v1", state: "approved-scoped", scope: ["src", "architecture"] }));
  return root;
}
const designBlock = (value) => ["```pipeline-architecture-design", typeof value === "string" ? value : JSON.stringify(value), "```"].join("\n");

test("B14: with a design block the planning surface is its declared implementationSurface, prose path tokens do not count", () => {
  const root = surfaceRoot();
  try {
    const prd = ["# PRD", "The close reads architecture/adoption-state.json and src/prose-only.js later.", designBlock({ implementationSurface: ["src/a.js", "src/b.js"] })].join("\n");
    assert.deepEqual(extractPlanningSurfacePaths(root, prd), ["src/a.js", "src/b.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("B14: an unreadable design block, or one without a surface list, keeps the prose scan", () => {
  const root = surfaceRoot();
  try {
    const prose = "Touches src/prose-only.js.";
    assert.deepEqual(extractPlanningSurfacePaths(root, `${prose}\n${designBlock("{ not json")}`), ["src/prose-only.js"]);
    assert.deepEqual(extractPlanningSurfacePaths(root, `${prose}\n${designBlock({ modules: [] })}`), ["src/prose-only.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("B14: the fitness repair names where the surface comes from and the declaring field", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/f/prd.md", paths: ["src/a.js"] },
    deps: { readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "blocked",
        summary: { passCount: 9, findingCount: 1, exceptedCount: 0, unavailableCount: 0, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [...Array.from({ length: 9 }, (_, index) => ({ classId: index + 1, outcome: "pass" })),
          { classId: 10, propertyId: "x", outcome: "finding", violations: ["src/a.js"] }],
      }) },
  });
  assert.equal(result.nextAction.code, "ARCHITECTURE-FITNESS-REPAIR");
  assert.match(result.nextAction.guidance, /implementationSurface/u);
  assert.match(result.nextAction.guidance, /pipeline-architecture-design/u);
});

// C93-1 (P0-1): follow-up feature on a materialized repo evaluates draft PRD planning surface and fitness when preApprovalPreview: true, while default remains fail-closed.
function materializedFollowupRoot({ prdText }) {
  const root = fixture();
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const f1Prd = [
    "# Feature 1",
    designBlock({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["specs/f1/", "src/", "tests/", "architecture/"], rationale: "f1" },
      modules: [{
        id: "application", responsibility: "App module", nonResponsibilities: [],
        ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/app.mjs"],
        allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/app.test.mjs"], adrReferences: [],
      }],
      implementationSurface: ["src/app.mjs", "tests/app.test.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "test-followup", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: {} },
    }),
  ].join("\n");
  const parsed = parseArchitectureDesign(f1Prd);
  const targets = architectureDesignTargets(parsed);
  for (const [rel, text] of [
    ["AGENTS.md", "# Project\n\nSee [architecture/map/index.md](architecture/map/index.md).\n"],
    ["project/pipeline.yaml", "schema: pipeline.manifest.v2\n"],
    ["project/pipeline.json", JSON.stringify({ project: "followup-fixture", verify: "node --test", handover: "docs/state.md" }) + "\n"],
    ["src/app.mjs", "export const ok = true;\n"],
    ["tests/app.test.mjs", "import assert from 'node:assert/strict'; assert.ok(true);\n"],
    ["specs/f1/prd.md", f1Prd],
    ["specs/f2/prd.md", prdText],
    ...targets.map((t) => [t.path, t.bytes]),
  ]) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text, "utf8");
  }
  mkdirSync(join(root, "docs/adr"), { recursive: true });
  writeFileSync(join(root, "architecture/design-materialization.json"), `${JSON.stringify({
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "f1", planPath: "specs/f1/prd.md", planSha256: sha(f1Prd), specSha256: sha("spec1"),
    designSha256: sha(`${JSON.stringify(parsed, null, 2)}\n`),
    targets: targets.map((t) => ({ path: t.path, sha256: sha(t.bytes) })),
  }, null, 2)}\n`, "utf8");
  writeFileSync(join(root, "project/pipeline-state.json"), `${JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: "f2", planPath: "specs/f2/prd.md", phase: "design" },
    planApproved: false,
    closedFeatures: [{ id: "f1", planPath: "specs/f1/prd.md", closedAt: "2026-10-01T00:00:00.000Z" }],
  }, null, 2)}\n`, "utf8");
  return root;
}

test("C93-1 P0-1: default inspectArchitectureEntryReadiness stays fail-closed on materialized repo before approval, while preApprovalPreview evaluates draft PRD", () => {
  const root = materializedFollowupRoot({ prdText: "# Feature 2\nUpdate src/app.mjs.\n" });
  try {
    const strict = inspectArchitectureEntryReadiness({ rootDir: root, taskScope: "specs/f2/prd.md", deps: { readCheckpointArchitectureDebt: clearCheckpointDebt } });
    assert.equal(strict.status, "blocked");
    assert.equal(strict.code, "ARCHITECTURE-DESIGN-APPROVAL-REQUIRED");

    const previewReady = inspectArchitectureEntryReadiness({ rootDir: root, taskScope: "specs/f2/prd.md", preApprovalPreview: true, deps: { readCheckpointArchitectureDebt: clearCheckpointDebt } });
    assert.equal(previewReady.status, "ready", JSON.stringify(previewReady));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-1 P0-1: preApprovalPreview blocks on missing planning surface, planning fitness finding, unavailable fitness, and blocked decisions", () => {
  const noSurface = materializedFollowupRoot({ prdText: "# Feature 2\nNo paths mentioned here at all.\n" });
  try {
    const missing = inspectArchitectureEntryReadiness({ rootDir: noSurface, taskScope: "specs/f2/prd.md", preApprovalPreview: true, deps: { readCheckpointArchitectureDebt: clearCheckpointDebt } });
    assert.equal(missing.status, "blocked");
    assert.equal(missing.code, "ARCHITECTURE-PLAN-SURFACE-MISSING");
  } finally { rmSync(noSurface, { recursive: true, force: true }); }

  const unowned = materializedFollowupRoot({ prdText: "# Feature 2\nTouches `lib/unowned-new.mjs`.\n" });
  try {
    const notReady = inspectArchitectureEntryReadiness({ rootDir: unowned, taskScope: "specs/f2/prd.md", preApprovalPreview: true, deps: { readCheckpointArchitectureDebt: clearCheckpointDebt } });
    assert.equal(notReady.status, "blocked");
    assert.equal(notReady.code, "ARCHITECTURE-FITNESS-NOT-READY");
    assert.ok(notReady.fitness.blockingOutcomes.some((o) => o.classId === 1));
    assert.deepEqual(notReady.nextAction.blockingOutcomes, notReady.fitness.blockingOutcomes);
    assert.deepEqual(notReady.nextAction.planningSurfacePaths, ["lib/unowned-new.mjs"]);
  } finally { rmSync(unowned, { recursive: true, force: true }); }

  const valid = materializedFollowupRoot({ prdText: "# Feature 2\nTouches `src/app.mjs`.\n" });
  try {
    const unavailable = inspectArchitectureEntryReadiness({ rootDir: valid, taskScope: "specs/f2/prd.md", preApprovalPreview: true, deps: {
      readCheckpointArchitectureDebt: clearCheckpointDebt,
      evaluateArchitectureFitness: () => { throw new Error("boom"); },
    } });
    assert.equal(unavailable.status, "blocked");
    assert.equal(unavailable.code, "ARCHITECTURE-FITNESS-UNAVAILABLE");
    assert.deepEqual(unavailable.nextAction.planningSurfacePaths, ["src/app.mjs"]);

    const decisionBlocked = inspectArchitectureEntryReadiness({ rootDir: valid, taskScope: "specs/f2/prd.md", preApprovalPreview: true, deps: {
      readCheckpointArchitectureDebt: clearCheckpointDebt,
      inspectDecisions: ({ area }) => ({ area, status: "blocked", code: "ARCH-DECISION-EFFECTIVE-UNRESOLVED", decisions: [], findings: [{ code: "DECISION-MISSING", path: "docs/adr/0001.md" }] }),
    } });
    assert.equal(decisionBlocked.status, "blocked");
    assert.equal(decisionBlocked.code, "ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED");
    assert.deepEqual(decisionBlocked.nextAction.planningSurfacePaths, ["src/app.mjs"]);
  } finally { rmSync(valid, { recursive: true, force: true }); }
});

test("C99-C: ARCHITECTURE-FITNESS-REPAIR guidance directs new-module additions through the 0-override additive route and roles/elephant.md stays synced", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    planningSurface: { planPath: "specs/f/prd.md", paths: ["src/new-mod.js"] },
    deps: {
      readCheckpointArchitectureDebt: clearCheckpointDebt,
      checkPlanningAdoptionDisposition: readyDisposition,
      evaluateArchitectureFitness: () => ({
        overallStatus: "blocked",
        summary: { passCount: 9, findingCount: 1, exceptedCount: 0, unavailableCount: 0, unsupportedCount: 0, unknownCount: 0, totalClasses: 10 },
        outcomes: [
          { classId: 1, propertyId: "module-identity-ownership", outcome: "finding", violations: ["src/new-mod.js"] },
          ...Array.from({ length: 9 }, (_, index) => ({ classId: index + 2, outcome: "pass" })),
        ],
      }),
    },
  });
  assert.equal(result.nextAction.code, "ARCHITECTURE-FITNESS-REPAIR");
  assert.match(result.nextAction.guidance, /architecture-adoption\.mjs propose --json/u);
  assert.match(result.nextAction.guidance, /additiveDesignBlockTemplate/u);
  assert.match(result.nextAction.guidance, /pipeline-architecture-design/u);
  assert.match(result.nextAction.guidance, /materialize-architecture/u);
  assert.match(result.nextAction.guidance, /GS-17/u);

  const canon = readFileSync(join(repoRoot, "roles/elephant.md"), "utf8");
  const mirror = readFileSync(join(repoRoot, "plugins/pipeline-core/roles/elephant.md"), "utf8");
  assert.equal(mirror, canon, "roles/elephant.md and plugins/pipeline-core/roles/elephant.md must be byte-identical");
  assert.match(canon, /docs\/contracts\/\*\.md/u);
  assert.match(canon, /prepare-dispatch\.mjs wave/u);
});

test("AC-264 C101-C: extractPlanningSurfacePaths strips non-design fenced blocks and out-of-scope sections and prefers explicit surface headings", () => {
  const root = surfaceRoot();
  try {
    const withNoise = [
      "# Feature PRD",
      "Context mentions docs/overview.md in prose.",
      "```bash",
      "node scripts/example-only.mjs",
      "cat src/fenced-example.js",
      "```",
      "## Out of Scope",
      "- Do not touch src/out-of-scope.js",
      "### Nested Exclusion",
      "- Also ignore lib/nested-excluded.mjs",
      "## Non-Goals",
      "- Skip scripts/non-goal.mjs",
      "## Nicht-Ziele",
      "- Ignoriere src/nicht-ziel.js",
      "## Excluded Paths",
      "- Never touch src/excluded.js",
      "## Scope",
      "- Real work modifies src/real-target.js",
    ].join("\n");
    assert.deepEqual(extractPlanningSurfacePaths(root, withNoise), ["docs/overview.md", "src/real-target.js"]);

    const withExplicitHeading = [
      "# Feature PRD",
      "Background prose cites docs/ignored-prose.md and scripts/other.mjs.",
      "## Implementation Surface",
      "- `src/chosen.js`",
      "- `lib/helper.mjs`",
      "## Out of Scope",
      "- `src/ignored-after.js`",
      "## Acceptance",
      "See tests/ignored-later.test.mjs.",
    ].join("\n");
    assert.deepEqual(extractPlanningSurfacePaths(root, withExplicitHeading), ["lib/helper.mjs", "src/chosen.js"]);

    const withOwnedPaths = [
      "# Feature",
      "Intro cites src/prose.js.",
      "### Target Files",
      "- `src/target-only.js`",
      "## Notes",
      "More prose src/notes.js.",
    ].join("\n");
    assert.deepEqual(extractPlanningSurfacePaths(root, withOwnedPaths), ["src/target-only.js"]);

    const withEmptySurfaceHeading = [
      "# Feature",
      "## Implementation Surface",
      "TBD",
      "## Details",
      "Modifies src/fallback.js.",
    ].join("\n");
    assert.deepEqual(extractPlanningSurfacePaths(root, withEmptySurfaceHeading), ["src/fallback.js"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
