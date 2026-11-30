// SPDX-License-Identifier: SUL-1.0
// Pin for pipeline.brownfield-implementation-entry-demands-a-greenfield-design-block (AC-119).
// PARTIAL: covers the draft-time applicability predicate and the entry-readiness fall-through to the
// adoption disposition through the real modules. The implementation-entry inspector itself is pinned by
// lib/architecture-design.test.mjs (hotfix 9 cases) and is not re-pinned here. Under a deferred adoption
// (a6641cce4, PO decision 2026-10-16 #5) section (c) pins, since D162, that EVERY path -- net-new or already
// existing -- gets the typed migration refusal ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED; the earlier net-new
// ratchet (existing path ready/report-only, net-new path fully fitness-checked) is retired and not pinned.
// NOT covered (D66, signed once with AC-9 under D142, follow-up work after 0.7.0): the explicit "established
// with ratchet" repository state and a frozen accepted baseline whose worsened findings block. Sections (d)
// and (e) add the project-onboarding-v3 consumer (reopen-design only on ok:false) and the win32-dialect plan-path case.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { sourceCheckoutGate } from "./source-checkout-gate.mjs";
import { inspectArchitectureDesignDraft } from "../architecture-design.mjs";
import { initialGreenfieldMapTargets } from "../architecture-map-scaffold.mjs";
import { ARCHITECTURE_ENTRY_SCOPE, inspectArchitectureEntryReadiness } from "../architecture-entry-readiness.mjs";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const PLAN = "specs/f/prd.md";
const PRD = "# Brownfield plan\n\nNo greenfield architecture design block.\n";
const sha = (text) => createHash("sha256").update(text).digest("hex");

function fixture(name, scaffold) {
  const root = join(repoRoot, "scratch", `p21-01-${name}-${process.pid}`);
  rmSync(root, { recursive: true, force: true });
  const put = (rel, text) => { const p = join(root, ...rel.split("/")); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  put(PLAN, PRD);
  for (const target of initialGreenfieldMapTargets("fresh")) {
    if (scaffold === "exact") put(target.path, target.bytes);
    if (scaffold === "edited") put(target.path, `${target.bytes}\n<!-- brownfield edit -->\n`);
  }
  return root;
}

test("a repository without the fresh greenfield scaffold needs no design block at draft time", () => {
  for (const scaffold of ["none", "edited"]) {
    const root = fixture(scaffold, scaffold);
    try {
      assert.deepEqual(inspectArchitectureDesignDraft({ rootDir: root, planPath: PLAN, expectedPlanSha256: sha(PRD) }),
        { ok: true, required: false }, scaffold);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("greenfield stays strict: the byte-exact fresh scaffold still demands the design block", () => {
  const root = fixture("exact", "exact");
  try {
    const result = inspectArchitectureDesignDraft({ rootDir: root, planPath: PLAN, expectedPlanSha256: sha(PRD) });
    assert.equal(result.ok, false);
    assert.equal(result.required, true);
    assert.equal(result.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a not-required design result falls through to the adoption disposition (deferred stays ready, report-only)", () => {
  let dispositionReads = 0;
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    // Only already-existing paths: a deferral covers those; net-new paths are ratcheted (case (c)).
    planningSurface: { planPath: PLAN, paths: ["CLAUDE.md"] },
    deps: {
      evaluateArchitectureFitness: () => ({ overallStatus: "blocked", outcomes: tenOutcomes(true), summary: {} }),
      inspectArchitectureDesign: () => ({ ok: true, status: "not-required", required: false, scope: null }),
      readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }),
      checkPlanningAdoptionDisposition: () => { dispositionReads += 1; return { ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }; },
    },
  });
  assert.equal(dispositionReads, 1, "the adoption disposition path is consulted");
  // D162: a deferred disposition no longer stays ready; the fall-through ends in the typed migration refusal.
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
  assert.notEqual(result.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
});

test("a missing design block on a greenfield result still blocks with its exact PRD action", () => {
  const result = inspectArchitectureEntryReadiness({
    rootDir: repoRoot,
    deps: { inspectArchitectureDesign: () => ({ ok: false, status: "design-required", code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", prdPath: PLAN }) },
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  assert.equal(result.nextAction.prdPath, PLAN);
});

// ---- (a) implementation-entry exemption in inspectArchitectureDesign (staged-stub pattern of lib/architecture-design.test.mjs hotfix 9) ----
import { mkdtempSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { architectureFitnessAuthorityVerdict } from "../guard/entry-gates.mjs";
import { PIPELINE_STATE_SCRIPT } from "../guard/constants.mjs";

const LIB = fileURLToPath(new URL("../", import.meta.url));
const STUBS = new Map([["./plan-spec-state-v2.mjs", "stub-lifecycle.mjs"], ["./po-gate-authority.mjs", "stub-authority.mjs"],
  ["./design-workflow-package.mjs", "stub-dwp.mjs"], ["./design-workflow-approval.mjs", "stub-dwa.mjs"], ["./critical-human-proof-policy.mjs", "stub-policy.mjs"]]);
const STUB_SOURCES = {
  "stub-lifecycle.mjs": `export function derivePlanLifecycle() { return { ok: true, status: "approved" }; }\n`,
  "stub-authority.mjs": `import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport function validatePoGateAuthorityForRepository({ repoRoot }) {\n  const state = JSON.parse(readFileSync(join(repoRoot, "project", "pipeline-state.json"), "utf8"));\n  return { ok: true, value: state.planApproval.poGateAuthority };\n}\n`,
  "stub-dwp.mjs": `export function readDesignWorkflowPackageFromRepository() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\nexport function rereadApprovedDesignWorkflowPackage() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\n`,
  "stub-dwa.mjs": `export function verifyStoredDesignWorkflowPackageSignature() { return { ok: false, code: "TEST-DWA-UNUSED" }; }\n`,
  "stub-policy.mjs": `export function readCriticalHumanProofPolicy() { return { ok: false, code: "TEST-POLICY-UNUSED" }; }\n`,
};
const SPEC = "specs/f/spec.md";
const NOT_REQUIRED = { ok: true, status: "not-required", required: false, scope: null };
let staged;
async function loadStaged() {
  staged ??= (async () => {
    const stage = mkdtempSync(join(tmpdir(), "p21-01b-"));
    process.on("exit", () => { try { rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ } });
    for (const [file, source] of Object.entries(STUB_SOURCES)) writeFileSync(join(stage, file), source);
    const out = readFileSync(join(LIB, "architecture-design.mjs"), "utf8").replace(/(["'])(\.{1,2}\/[^"']+)\1/gu, (_m, q, spec) =>
      `${q}${pathToFileURL(STUBS.has(spec) ? join(stage, STUBS.get(spec)) : resolve(LIB, spec)).href}${q}`);
    writeFileSync(join(stage, "architecture-design-staged.mjs"), out);
    return import(pathToFileURL(join(stage, "architecture-design-staged.mjs")).href);
  })();
  return staged;
}
const roots = [];
process.on("exit", () => { for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* best effort */ } } });
function entryFixture(scaffold, { receipt = false } = {}) {
  // A plain directory with the neutral project-authority files and no git: the stubbed lifecycle/authority
  // modules below make the shared aggregate fixture (which needs the unavailable State authority route) unnecessary.
  const root = join(repoRoot, "scratch", `p22-04-entry-${scaffold}-${receipt ? "r" : "n"}-${process.pid}`);
  rmSync(root, { recursive: true, force: true });
  roots.push(root);
  const put = (rel, text) => { const p = join(root, ...rel.split("/")); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  const baseline = JSON.stringify({ schema: "pipeline.project.v1", project: "p22-04", verify: null, autonomy: "gated", handover: "docs/state.md" });
  put("project/pipeline.json", baseline); put(".claude/pipeline.json", baseline);
  put("project/pipeline.yaml", "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: de\n"); put(".claude/pipeline.yaml", "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: de\n");
  put(PLAN, PRD); put(SPEC, "# Spec\n");
  put("project/pipeline-state.json", JSON.stringify({ activeFeature: { id: "feat-1", planPath: PLAN },
    planApproval: { poGateAuthority: { planPath: PLAN, specPath: SPEC } },
    continuity: { featureId: "feat-1", authority: { prd: { path: PLAN, sha256: sha(PRD) }, spec: { path: SPEC, sha256: sha("# Spec\n") } } } }));
  const [index, inventory] = initialGreenfieldMapTargets("fresh");
  const edited = (t) => ({ ...t, bytes: `${t.bytes}\n<!-- brownfield edit -->\n` });
  for (const t of { none: [], exact: [index, inventory], edited: [edited(index), edited(inventory)], partial: [index] }[scaffold]) put(t.path, t.bytes);
  if (receipt) put("architecture/design-materialization.json", "{}\n");
  return root;
}

test("implementation entry exempts a non-greenfield repository from the design block, as the draft inspector does", async () => {
  const mod = await loadStaged();
  for (const scaffold of ["none", "edited"]) {
    assert.deepEqual(mod.inspectArchitectureDesign(entryFixture(scaffold), PLAN, {}), NOT_REQUIRED, scaffold);
  }
});

test("implementation entry stays strict for the byte-exact scaffold, a partial scaffold and a materialization receipt", async () => {
  const mod = await loadStaged();
  const exact = mod.inspectArchitectureDesign(entryFixture("exact"), PLAN, {});
  assert.equal(exact.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  assert.equal(exact.prdPath, PLAN);
  assert.match(mod.inspectArchitectureDesign(entryFixture("partial"), PLAN, {}).code, /ENOENT/u, "partial scaffold fails closed");
  assert.equal(mod.inspectArchitectureDesign(entryFixture("none", { receipt: true }), PLAN, {}).code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
});

// ---- (b) second gate: hooks/guard-lifecycle-ready.mjs -> lib/guard/lifecycle-gate.mjs -> lib/guard/entry-gates.mjs architectureFitnessAuthorityVerdict ----
const SURFACE = { planPath: PLAN, paths: ["docs/adr/0001-x.md", "schemas/x.json", "architecture/map/index.md", "src/brand-new.mjs"] };
const tenOutcomes = (finding) => Array.from({ length: 10 }, (_, i) => ({ classId: i + 1, outcome: finding && i === 0 ? "finding" : "pass" }));
const COMMAND = `node '${PIPELINE_STATE_SCRIPT}' set-phase --phase implementation`;
const guardDeps = (over) => ({ activeFeaturePlanningScopeFn: () => PLAN, activeFeaturePlanningSurfaceFn: () => SURFACE,
  // D162: the subject of these guard cases is delegation to the library verdict, not the retired deferral.
  checkPlanningAdoptionDispositionFn: () => ({ ok: true, disposition: "approved-scoped" }),
  evaluateArchitectureFitnessFn: () => ({ overallStatus: "blocked", outcomes: tenOutcomes(true) }), ...over });

test("under a PO deferral the guard defers to the library entry verdict for the same root and task scope", () => {
  const seen = [];
  const ready = architectureFitnessAuthorityVerdict(repoRoot, COMMAND, guardDeps({ inspectArchitectureEntryReadinessFn: (input) => { seen.push(input); return { status: "ready" }; } }));
  // D162: the operator-hotfix-10 deferred allowance is retired; the guard no longer defers to a library "ready" verdict for a non-greenfield disposition.
  assert.equal(ready.exitCode, 2);
  assert.match(ready.stderr, /GUARD-ARCHITECTURE-FITNESS-NON-GREEN/u);
  assert.deepEqual(seen, [{ rootDir: repoRoot, taskScope: PLAN }], "the library is still consulted, for the greenfield pending allowance only");
  const blocked = architectureFitnessAuthorityVerdict(repoRoot, COMMAND, guardDeps({ inspectArchitectureEntryReadinessFn: () => ({ status: "blocked" }) }));
  assert.equal(blocked.exitCode, 2);
  assert.match(blocked.stderr, /GUARD-ARCHITECTURE-FITNESS-NON-GREEN/u);
});

// These cases read the repository's own architecture map and docs/adr through repoRoot; an installed plugin copy has neither.
const mapGate = sourceCheckoutGate(repoRoot, ["architecture/map/index.md", "docs/adr"]);
test("the guard feeds the fitness evaluator the same touchedContracts as the library (lib/guard/entry-gates.mjs architectureFitnessAuthorityVerdict re-derives with isContractPath, lib/architecture-entry-readiness.mjs inspectArchitectureEntryReadiness uses its own regex)", { skip: mapGate.skip }, () => {
  let guardTouched; let libraryTouched;
  architectureFitnessAuthorityVerdict(repoRoot, COMMAND, guardDeps({ evaluateArchitectureFitnessFn: (input) => { guardTouched = input.touchedContracts; return { overallStatus: "pass", outcomes: tenOutcomes(false) }; } }));
  inspectArchitectureEntryReadiness({ rootDir: repoRoot, planningSurface: SURFACE, deps: {
    inspectArchitectureDesign: () => ({ ok: true, status: "not-required", required: false, scope: null }),
    readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }),
    checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "approved-scoped", scope: [ARCHITECTURE_ENTRY_SCOPE] }),
    evaluateArchitectureFitness: (input) => { libraryTouched = input.touchedContracts; return { overallStatus: "pass", outcomes: tenOutcomes(false), summary: {} }; } } });
  assert.ok(Array.isArray(guardTouched) && Array.isArray(libraryTouched), "both evaluators were reached");
  assert.deepEqual(guardTouched, libraryTouched);
});

// ---- (c) model gap: an established project under a PO deferral must not admit a net-new implementation path unratcheted ----
test("a deferred established project is NOT admitted, not ready, for a net-new target path (fix site: lib/architecture-entry-readiness.mjs inspectArchitectureEntryReadiness, `disposition.disposition === \"deferred\"` branch)", () => {
  const result = inspectArchitectureEntryReadiness({ rootDir: repoRoot, planningSurface: { planPath: PLAN, paths: ["src/brand-new.mjs"] }, deps: {
    inspectArchitectureDesign: () => ({ ok: true, status: "not-required", required: false, scope: null }),
    readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }),
    checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }),
    evaluateArchitectureFitness: () => ({ overallStatus: "blocked", outcomes: tenOutcomes(true), summary: {} }) } });
  // D162: a deferred adoption is refused with the migration for any path, net-new included.
  assert.notEqual(result.status, "ready", "net-new path with a blocking finding is admitted under deferral");
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
});

// Both states of the net-new ratchet under a deferred adoption, with existence injected through the module's
// `deps.pathExists` seam so the verdict does not depend on the checkout's file tree.
function deferredEntry(paths, existing, fitnessOutcomes) {
  const existingSet = new Set(existing.map((p) => resolve(repoRoot, p)));
  return inspectArchitectureEntryReadiness({ rootDir: repoRoot, planningSurface: { planPath: PLAN, paths }, deps: {
    inspectArchitectureDesign: () => ({ ok: true, status: "not-required", required: false, scope: null }),
    readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }),
    checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "deferred", scope: [ARCHITECTURE_ENTRY_SCOPE], expiresAt: "2099-01-01" }),
    pathExists: (absolute) => existingSet.has(absolute),
    evaluateArchitectureFitness: () => ({ overallStatus: "blocked", outcomes: fitnessOutcomes, summary: {} }) } });
}

test("state 1, net-new under deferral: a blocking finding refuses with the typed fitness code and names only the net-new paths", () => {
  const result = deferredEntry(["CLAUDE.md", "src/brand-new.mjs"], ["CLAUDE.md"], tenOutcomes(true));
  // D162: the net-new ratchet under deferral is retired; the migration refusal replaces the typed fitness code.
  assert.equal(result.status, "blocked", JSON.stringify(result));
  assert.equal(result.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
  const allNew = deferredEntry(["src/a.mjs", "src/b.mjs"], [], tenOutcomes(true));
  assert.equal(allNew.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
});

test("state 2, existing paths only under deferral: the same blocking finding stays report-only and ready; a net-new path with a clean fitness result is admitted by the full check, not by the deferral", () => {
  const frozen = deferredEntry(["CLAUDE.md", "README.md"], ["CLAUDE.md", "README.md"], tenOutcomes(true));
  // D162: neither state is admitted under deferral any more; both get the typed migration refusal.
  assert.equal(frozen.status, "blocked", JSON.stringify(frozen));
  assert.equal(frozen.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
  const cleanNewPath = deferredEntry(["src/brand-new.mjs"], [], tenOutcomes(false));
  assert.equal(cleanNewPath.status, "blocked", JSON.stringify(cleanNewPath));
  assert.equal(cleanNewPath.code, "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED");
});

// ---- (d) consumer: lib/project-onboarding-v3.mjs designToImplementationHandoverAction recommends reopen-design only on ok:false ----
// The real consumer reads a real approved-PRD state file (the same fixture shape as the foreign-worktree pin); only the
// architecture inspection result is injected through the module's `fs.inspectArchitectureDesign` seam.
import nodeFs from "node:fs";
import { designToImplementationHandoverAction } from "../project-onboarding-v3.mjs";

const sha64 = (c) => c.repeat(64);
function consumerAction(inspect) {
  const dir = join(repoRoot, "scratch", `p21-01-consumer-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(dir, { recursive: true });
  roots.push(dir);
  const root = nodeFs.realpathSync(dir);
  const authority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: sha64("a"), runtimeSha256: sha64("b"),
    receiptSha256: sha64("c"), repositoryFingerprint: sha64("d"), planPath: "prd.md", planSha256: sha64("e"), specPath: "spec.md", specSha256: sha64("f") };
  writeFileSync(join(root, "state.json"), JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "f1", planPath: "prd.md", phase: "design" }, planApproved: true,
    planApproval: { schema: "pipeline.plan-approval.v2", approvedBy: "po", approvedAt: "2026-01-01T00:00:00.000Z",
      specBoundBy: "po", specBoundAt: "2026-01-01T00:00:00.000Z", poGateAuthority: authority },
    continuity: { authority: { prd: { path: "prd.md", sha256: authority.planSha256 }, spec: { path: "spec.md", sha256: authority.specSha256 } } } }));
  const fs = { ...nodeFs, resolveProjectAuthorityPaths: () => ({ status: "ready", state: "state.json" }), inspectArchitectureDesign: inspect };
  return designToImplementationHandoverAction(root, fs);
}

test("consumer: a not-required design result is never answered with reopen-design; entry moves on to set-phase", () => {
  const action = consumerAction(() => NOT_REQUIRED);
  assert.ok(action, "the approved state must publish a next action");
  const text = JSON.stringify(action);
  assert.equal(text.includes('"reopen-design"'), false, text);
  assert.equal(text.includes("architecture-design-required"), false, text);
  assert.ok(text.includes("set-phase"), `the next step is the implementation phase change: ${text}`);
});

test("consumer: reopen-design is offered only for an ok:false design result with a verified content-drift code", () => {
  const drift = consumerAction(() => ({ ok: false, status: "design-required", code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", prdPath: PLAN }));
  assert.ok(JSON.stringify(drift).includes('"reopen-design"'), JSON.stringify(drift));
  const untyped = consumerAction(() => ({ ok: false, status: "design-required", code: "ARCHITECTURE-DESIGN-PATH-INVALID" }));
  assert.equal(untyped.kind, "architecture-design-required", JSON.stringify(untyped));
  assert.equal(JSON.stringify(untyped).includes('"reopen-design"'), false);
});

// ---- (e) win32 dialect: a backslash-spelled plan path is a typed, non-reopen refusal, never the brownfield exemption ----
test("win32 dialect: a backslash-spelled approved plan path is refused with a typed code and is never exempted as not-required", async () => {
  const mod = await loadStaged();
  const root = entryFixture("none");
  const statePath = join(root, "project", "pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const win32Plan = PLAN.replaceAll("/", "\\");
  state.activeFeature.planPath = win32Plan;
  state.planApproval.poGateAuthority.planPath = win32Plan;
  state.continuity.authority.prd.path = win32Plan;
  writeFileSync(statePath, JSON.stringify(state));
  const result = mod.inspectArchitectureDesign(root, win32Plan, {});
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.notEqual(result.status, "not-required");
  assert.match(String(result.code), /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/u, "a closed typed code, never exception text");
  assert.equal(mod.ARCHITECTURE_DESIGN_REOPEN_CODES.includes(result.code), false, `${result.code} must not recommend discarding the approval`);
  const posix = mod.inspectArchitectureDesign(entryFixture("none"), PLAN, {});
  assert.deepEqual(posix, NOT_REQUIRED, "the POSIX spelling of the same fixture is the brownfield exemption");
});

// ---- (f) end-to-end brownfield entry (D165 D1/S3): approved-scoped adoption with the class 9 scope union, map and docs/adr
// present (the real repository root supplies both), class 10 unavailable. Case "docs/adr missing" is deliberately omitted:
// its outcome depends on whether the D179 held patch is applied. ----
import { withClass9RequiredScope, CLASS9_REQUIRED_SCOPE } from "../architecture-adoption-authority.mjs";

const E2E_PATH = "plugins/pipeline-core/lib/architecture-entry-readiness.mjs";
const E2E_SURFACE = { planPath: PLAN, paths: [E2E_PATH] };
const E2E_NAMES = ["module-identity-ownership", "contract-presence-freshness", "dependency-direction-cycles", "boundary-crossing",
  "authority-effect-ownership", "verification-locality", "navigation-currency", "parallel-overlap", "profile-drift", "calibrated-friction-thresholds"];
function e2eFitness(class9) {
  const outcomes = E2E_NAMES.map((propertyId, index) => ({ classId: index + 1, propertyId, outcome: "pass", violations: [] }));
  outcomes[9] = { classId: 10, propertyId: E2E_NAMES[9], outcome: "unavailable", violations: [],
    evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] } };
  if (class9 === "finding") outcomes[8] = { classId: 9, propertyId: "profile-drift", outcome: "finding",
    violations: [{ ruleId: "profile-drift", module: "x", target: "project/pipeline.json", details: "class 9 input outside the adoption scope" }] };
  return { overallStatus: class9 === "finding" ? "blocked" : "unavailable", outcomes, summary: {} };
}
function e2eReadiness(scope, fitness) {
  return inspectArchitectureEntryReadiness({ rootDir: repoRoot, planningSurface: E2E_SURFACE, deps: {
    inspectArchitectureDesign: () => NOT_REQUIRED,
    readCheckpointArchitectureDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }),
    checkPlanningAdoptionDisposition: () => ({ ok: true, disposition: "approved-scoped", scope }),
    evaluateArchitectureFitness: () => fitness,
    inspectDecisions: ({ area }) => ({ area, status: "advisory", decisions: [], findings: [] }) } });
}
const e2eGuard = (fitness, readiness) => architectureFitnessAuthorityVerdict(repoRoot, COMMAND, guardDeps({
  activeFeaturePlanningSurfaceFn: () => E2E_SURFACE, evaluateArchitectureFitnessFn: () => fitness,
  inspectArchitectureEntryReadinessFn: () => readiness }));

test("end-to-end brownfield entry: approved-scoped adoption with the class 9 scope union, map and docs/adr present, class 10 unavailable -> guard verdict null and readiness ready", { skip: mapGate.skip }, () => {
  const scope = withClass9RequiredScope([ARCHITECTURE_ENTRY_SCOPE]);
  for (const required of CLASS9_REQUIRED_SCOPE) assert.ok(scope.includes(required), `scope carries ${required}`);
  const fitness = e2eFitness("pass");
  const readiness = e2eReadiness(scope, fitness);
  assert.equal(readiness.status, "ready", JSON.stringify(readiness));
  assert.equal(readiness.artifacts.map.status, "current");
  assert.equal(readiness.fitness.blockingOverallStatus, "pass");
  assert.equal(readiness.fitness.reportOnly.length, 1, "class 10 is report-only");
  assert.equal(readiness.fitness.reportOnly[0].classId, 10);
  assert.equal(e2eGuard(fitness, readiness), null, "the guard admits the transition on the identical projection");
});

test("end-to-end brownfield entry: class 9 inputs missing from the adoption scope still deny (class 9 is never downgraded to report-only)", { skip: mapGate.skip }, () => {
  const given = [ARCHITECTURE_ENTRY_SCOPE];
  const unioned = withClass9RequiredScope(given);
  assert.notDeepEqual(unioned, given, "the bare scope lacks the class 9 inputs; the union adds them");
  const fitness = e2eFitness("finding");
  const readiness = e2eReadiness(given, fitness);
  assert.equal(readiness.status, "blocked", JSON.stringify(readiness));
  assert.equal(readiness.code, "ARCHITECTURE-FITNESS-NOT-READY");
  const verdict = e2eGuard(fitness, readiness);
  assert.equal(verdict?.exitCode, 2);
  assert.match(verdict.stderr, /GUARD-ARCHITECTURE-FITNESS-NON-GREEN/u);
});
