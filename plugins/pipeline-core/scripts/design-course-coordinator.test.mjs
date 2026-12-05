// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir, devNull } from "node:os";
import { join, resolve } from "node:path";
import { DESIGN_COURSE_RETIRED } from "../lib/retired-design-codes.mjs";
import { inspectDesignCourse } from "./design-course-coordinator.mjs";
const completionCases = [];
function test(name, optionsOrRun, possibleRun) {
  const options = typeof optionsOrRun === "function" ? {} : optionsOrRun ?? {};
  const run = typeof optionsOrRun === "function" ? optionsOrRun : possibleRun;
  if (typeof name !== "string" || typeof run !== "function") throw new TypeError("invalid callback registration");
  const entry = { id: "K19" + String(completionCases.length + 1).padStart(3, "0"), name, run };
  if (options.skip === true) entry.mode = "skip";
  completionCases.push(entry);
}


test("retired course inspection returns DESIGN-COURSE-RETIRED for every runner, without authority or git access", () => {
  const root = mkdtempSync(join(tmpdir(), "design-course-coordinator-"));
  try {
    mkdirSync(join(root, "project"));
    writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
      planSubmission: { profile: "feature", featureId: "greenfield-feature" },
    }));
    const runGit = () => { throw new Error("retired coordinator must not run git"); };
    for (const runner of ["claude", "codex", undefined]) {
      const result = inspectDesignCourse({ rootDir: resolve(root), runner, runGit });
      assert.equal(result.ok, false);
      assert.equal(result.code, DESIGN_COURSE_RETIRED);
      assert.equal(result.implementationAuthority, false);
      assert.equal(typeof result.hint, "string");
      assert.equal(result.advisor, undefined);
      assert.equal(result.readiness, undefined);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C66 F26a, restated by C75 Z (QG-04; AC-264 closest, Spec unchanged; Codex report #268). Intent kept: the readiness route a reader is pointed at is one that exists and runs, never a
// library host with no entry point. ADR-0085 retired the two readiness bootstrap scripts (they answer DESIGN-COURSE-RETIRED before parsing), so the live route is
// `prepare-dispatch.mjs design-review`, the native `readiness-reviewer` child, then `design-review-receipt.mjs create`; the coordinator and the reviewer definition name that and no retired script.
test("the readiness route names prepare-dispatch.mjs design-review and design-review-receipt.mjs create, in the coordinator and in the reviewer definition, and no retired readiness script", () => {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const coordinator = readFileSync(join(here, "design-course-coordinator.mjs"), "utf8");
  const reviewer = readFileSync(join(here, "..", "agents", "readiness-reviewer.md"), "utf8");
  assert.match(coordinator, /prepare: "scripts\/prepare-dispatch\.mjs design-review"/u);
  assert.match(coordinator, /receipt: "scripts\/design-review-receipt\.mjs create"/u);
  assert.doesNotMatch(coordinator, /design-readiness-(?:bootstrap|host)/u);
  assert.match(reviewer, /prepare-dispatch\.mjs design-review/u);
  assert.match(reviewer, /design-review-receipt\.mjs\s+create/u);
  assert.doesNotMatch(reviewer, /codex-design-readiness-host\.mjs/u);
});

test("GF16-13: lintDesignPackage returns one consolidated checklist covering Vertical-Slice-First, AC table rows, module slice IDs, size-budget fit, and ADR draft binding", async () => {
  const mod = await import("../lib/design-size-budget.mjs");
  assert.equal(typeof mod.lintDesignPackage, "function", "lintDesignPackage must be exported");
  const root = mkdtempSync(join(tmpdir(), "design-lint-"));
  try {
    mkdirSync(join(root, "specs", "feat-x"), { recursive: true });
    mkdirSync(join(root, "docs", "adr"), { recursive: true });
    writeFileSync(join(root, "docs", "adr", "draft-cache-policy.md"), "# Draft ADR: Cache Policy\n\nStatus: draft\n");
    writeFileSync(join(root, "specs", "feat-x", "prd.md"), "# PRD\n\n```pipeline-architecture-design\n" + JSON.stringify({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "docs/contracts/"], rationale: "test" },
      modules: [
        { id: "core", responsibility: "core", nonResponsibilities: ["ui"], ownedPaths: ["src/core/**"], publicContracts: ["docs/contracts/core.md"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/core.test.mjs"], adrReferences: ["docs/adr/draft-cache-policy.md"] },
        { id: "ui", responsibility: "ui", nonResponsibilities: ["core"], ownedPaths: ["src/ui/**"], publicContracts: ["docs/contracts/ui.md"], allowedDependencies: ["core"], authorityEffects: [], verificationEntryPoints: ["tests/ui.test.mjs"], adrReferences: [] },
      ],
      implementationSurface: ["src/core/a.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "default", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } },
    }) + "\n```\n");
    // Broken spec: no Vertical-Slice-First, no AC- table row, oversized text
    writeFileSync(join(root, "specs", "feat-x", "spec.md"), `# Spec\n\n${"word ".repeat(2600)}\n`);
    const result = mod.lintDesignPackage({ root, prdPath: "specs/feat-x/prd.md", specPath: "specs/feat-x/spec.md", profile: "feature" });
    assert.equal(result.ok, false);
    const codes = new Set(result.fixes.map((f) => f.code));
    for (const expected of ["LINT-VERTICAL-SLICE-FIRST", "LINT-AC-TABLE", "LINT-MODULE-SLICE-ID", "LINT-SIZE-BUDGET", "LINT-ADR-DRAFT-UNBOUND"]) {
      assert.ok(codes.has(expected), `expected consolidated fix ${expected}, got ${JSON.stringify([...codes])}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("GF16-13: pre-structured Spec scaffold pre-populates Vertical-Slice, AC table, module slice IDs, size-budget, and foundational decisions headings and passes lint", async () => {
  const mod = await import("../lib/design-size-budget.mjs");
  const coord = await import("./design-course-coordinator.mjs");
  assert.equal(typeof mod.renderPrestructuredSpecScaffold, "function", "renderPrestructuredSpecScaffold must be exported");
  assert.equal(typeof coord.lintDesignPackage, "function", "design-course-coordinator.mjs must re-export lintDesignPackage");
  const scaffold = mod.renderPrestructuredSpecScaffold({
    taskId: "FEAT-1",
    title: "Sample Feature",
    profile: "feature",
    modules: [{ id: "core", ownedPaths: ["src/core/**"] }, { id: "ui", ownedPaths: ["src/ui/**"] }],
  });
  assert.match(scaffold, /Slice order \(vertical first\)/iu);
  assert.match(scaffold, /\| # \| Criterion \| Evidence \|/u);
  assert.match(scaffold, /\| AC-1 \|/u);
  assert.match(scaffold, /slice-core/u);
  assert.match(scaffold, /Size budget/iu);
  assert.match(scaffold, /## Foundational decisions/u);

  const root = mkdtempSync(join(tmpdir(), "design-scaffold-pass-"));
  try {
    mkdirSync(join(root, "specs", "feat-ok"), { recursive: true });
    writeFileSync(join(root, "specs", "feat-ok", "prd.md"), "# PRD\n\n```pipeline-architecture-design\n" + JSON.stringify({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "docs/contracts/"], rationale: "test" },
      modules: [
        { id: "core", responsibility: "core", nonResponsibilities: ["ui"], ownedPaths: ["src/core/**"], publicContracts: ["docs/contracts/core.md"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/core.test.mjs"], adrReferences: [] },
        { id: "ui", responsibility: "ui", nonResponsibilities: ["core"], ownedPaths: ["src/ui/**"], publicContracts: ["docs/contracts/ui.md"], allowedDependencies: ["core"], authorityEffects: [], verificationEntryPoints: ["tests/ui.test.mjs"], adrReferences: [] },
      ],
      implementationSurface: ["src/core/a.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "default", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } },
    }) + "\n```\n");
    writeFileSync(join(root, "specs", "feat-ok", "spec.md"), scaffold);
    const { runDesignSizeBudget } = await import("./design-size-budget.mjs");
    const linted = runDesignSizeBudget(["--lint", "--root", root, "--prd", "specs/feat-ok/prd.md", "--spec", "specs/feat-ok/spec.md", "--profile", "feature"]);
    assert.equal(linted.exitCode, 0, JSON.stringify(linted));
    assert.equal(linted.report.ok, true, JSON.stringify(linted.report.fixes));
    const cliScaffold = runDesignSizeBudget(["--scaffold", "--profile", "feature", "--task-id", "FEAT-2", "--title", "CLI"]);
    assert.equal(cliScaffold.exitCode, 0);
    assert.match(cliScaffold.report.scaffold, /# Spec FEAT-2: CLI/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

if (completionCases.length !== 4) throw new Error("case completion count drift: expected 4, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
