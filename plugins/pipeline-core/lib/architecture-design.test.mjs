// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspectArchitectureDesign, inspectArchitectureDesignDraft, parseArchitectureDesign, architectureDesignTargets, architectureDraftRepairGuidance, materializeArchitectureDesign, publishArchitectureDesignTargets } from "./architecture-design.mjs";
import { prepareAdoptionAuthority } from "./architecture-adoption-authority.mjs";
import { applyAdoptionDecision, checkPlanningAdoptionDisposition } from "./architecture-adoption-state.mjs";
import { inspectArchitectureEntryReadiness } from "./architecture-entry-readiness.mjs";
import { deriveMiniArchitectureDesign } from "./mini-express-plan.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { validatePoGateAuthorityForRepository } from "./po-gate-authority.mjs";
import { makeAggregateFixture as actualAuthorityFixture } from "./architecture-prospective-materialization.fixture.mjs";
import { initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER, createPoGateProfileReceipt, derivePoGateRepositoryFingerprint, poGateProfileReceiptPath, serializePoGateProfileReceipt } from "./po-gate-authority.mjs";
import { LEGACY_CALIBRATION, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { generateAdoptionProposal } from "../scripts/architecture-adoption.mjs";
import { loadConceptFile } from "../scripts/module-inventory.mjs";
import { checkArchitectureOverview, writeArchitectureOverview } from "../scripts/generate-architecture-overview.mjs";
import { run as runPipelineState } from "../scripts/pipeline-state.mjs";
import moduleSchema from "../schemas/pipeline.module-inventory.v1.json" with { type: "json" };

function design() {
  const module = { id: "application", responsibility: "Local application", nonResponsibilities: ["Network"],
    ownedPaths: ["src/**", "tests/**", "docs/contract.md"], publicContracts: ["docs/contract.md"],
    allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/application.test.mjs"], adrReferences: [] };
  return { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "docs/contract.md", "architecture/", "specs/"], rationale: "Explicit design scope" },
    modules: [module], implementationSurface: ["src/application.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "local", revision: 1,
      modules: [{ id: module.id, ownedPaths: module.ownedPaths, allowedDependencies: [], authorityEffects: [], verificationEntryPoints: module.verificationEntryPoints }],
      allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } },
    baseline: { schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [],
      ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 } } };
}
const prd = input => `# Design\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(input)}\n\`\`\`\n`;
test("architecture package explicitly carries bounded modules and renders only design artifacts", () => {
  const input = design();
  assert.deepEqual(parseArchitectureDesign(prd(input)), input);
  const targets = architectureDesignTargets(input);
  assert.deepEqual(targets.map(target => target.path), ["architecture/map/index.md", "architecture/map/application.md", "architecture/map/overview.html", "architecture/fitness-model.json", "architecture/baseline.json"]);
  assert.match(targets[1].bytes, /responsibility: "Local application"/u);
  assert.match(targets[0].bytes, /OKF v0\.1 concept bundle/u);
  assert.match(targets[1].bytes, /type: "Governed Module"/u);
  assert.match(targets[2].bytes, /id="module-application"/u);
  assert.equal(targets.some(target => target.path.startsWith("src/")), false);
  const root = mkdtempSync(join(tmpdir(), "architecture-frontmatter-"));
  try {
    const file = join(root, "application.md");
    writeFileSync(file, targets[1].bytes);
    const loaded = loadConceptFile(file, moduleSchema);
    assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
    assert.equal(loaded.module.id, "application");
    assert.deepEqual(loaded.module.ownedPaths, input.modules[0].ownedPaths);
    mkdirSync(join(root, "architecture/map"), { recursive: true });
    for (const target of targets.filter((row) => row.path.startsWith("architecture/map/"))) {
      writeFileSync(join(root, target.path), target.bytes);
    }
    assert.equal(checkArchitectureOverview(root).ok, true, "materialized human view must match exact map sources");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("C75 AC V11: the generated consumer map index names the AI observation boundary and links the shipped observation governance document", () => {
  const index = architectureDesignTargets(design()).find(target => target.path === "architecture/map/index.md").bytes;
  const section = /^## AI observation boundary\n([\s\S]*?)(?=\n## |(?![\s\S]))/mu.exec(index);
  assert(section, "the index carries an 'AI observation boundary' section");
  assert.match(section[1], /publicly/u);
  assert.match(section[1], /sanitiz/iu);
  const link = /\]\((skills\/capture-observation\/SKILL\.md)\)/u.exec(section[1]);
  assert(link, "the section links the observation governance document relative to the plugin root");
  assert(existsSync(join(import.meta.dirname, "..", link[1])), "the linked document ships in the plugin");
  assert(index.indexOf("## Governed Modules") < index.indexOf("## AI observation boundary"), "the module list keeps its place");
});
test("closed package refuses missing, duplicate, brownfield, broad, escaping and debt-bearing input", () => {
  assert.throws(() => parseArchitectureDesign("# Draft"), /PACKAGE-REQUIRED/u);
  assert.throws(() => parseArchitectureDesign(prd(design()) + prd(design())), /PACKAGE-REQUIRED/u);
  for (const mutate of [
    input => { input.repositoryKind = "brownfield"; },
    input => { input.disposition.scope = ["*"]; },
    input => { input.modules[0].id = "../escape"; },
    input => { input.modules[0].ownedPaths = ["../outside/**"]; },
    input => { input.implementationSurface = ["unowned.mjs"]; },
    input => { input.modules[0].verificationEntryPoints = []; },
    input => { input.modules[0].allowedDependencies = ["unbound"]; },
    input => { input.fitnessModel.modules = []; },
    input => { input.baseline.acceptedViolations = [{ invented: true }]; },
    input => { input.extra = "unreviewed"; },
  ]) {
    const input = design(); mutate(input);
    assert.throws(() => parseArchitectureDesign(prd(input)), /ARCHITECTURE-DESIGN-/u);
  }
});
test("compact greenfield package derives redundant fitness rows and zero baseline", (t) => {
  const input = design();
  const fullBytes = Buffer.byteLength(JSON.stringify(input));
  delete input.fitnessModel.modules;
  delete input.baseline;
  const compactBytes = Buffer.byteLength(JSON.stringify(input));
  assert.ok(compactBytes < fullBytes);
  t.diagnostic(`architecture design authoring bytes: ${fullBytes} -> ${compactBytes}`);
  const parsed = parseArchitectureDesign(prd(input));
  assert.deepEqual(parsed.fitnessModel.modules, [{ id: "application",
    ownedPaths: ["src/**", "tests/**", "docs/contract.md"], allowedDependencies: [], authorityEffects: [],
    verificationEntryPoints: ["tests/application.test.mjs"] }]);
  assert.deepEqual(parsed.baseline.ratchetMetrics,
    { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 });
  const targets = architectureDesignTargets(parsed);
  assert.deepEqual(JSON.parse(targets.find(row => row.path === "architecture/fitness-model.json").bytes).modules,
    parsed.fitnessModel.modules);
});
test("field-local diagnostics identify the single invalid architecture input", () => {
  for (const [mutate, field, code] of [
    [input => { input.disposition.scope[1] = "tests/**"; }, "disposition.scope[1]", "ARCHITECTURE-DESIGN-DISPOSITION-INVALID"],
    [input => { input.modules[0].ownedPaths[0] = "../escape/**"; }, "modules[0].ownedPaths[0]", "ARCHITECTURE-DESIGN-PATH-INVALID"],
    [input => { input.modules[0].publicContracts[0] = "docs/*"; }, "modules[0].publicContracts[0]", "ARCHITECTURE-DESIGN-PATH-INVALID"],
    [input => { input.modules[0].verificationEntryPoints[0] = "tests/*"; }, "modules[0].verificationEntryPoints[0]", "ARCHITECTURE-DESIGN-PATH-INVALID"],
    // Candidate 19 (Q7): the surface refusal names the entry that is invalid, not only the code.
    [input => { input.implementationSurface = ["src/application.mjs", "src/icons/"]; }, "implementationSurface[1]", "ARCHITECTURE-DESIGN-SURFACE-INVALID"],
    [input => { input.implementationSurface = ["unowned.mjs"]; }, "implementationSurface[0]", "ARCHITECTURE-DESIGN-SURFACE-INVALID"],
  ]) {
    const input = design(); mutate(input);
    assert.throws(() => parseArchitectureDesign(prd(input)), error =>
      error.message === code && error.field === field && typeof error.expected === "string");
  }
  const input = design();
  input.fitnessModel.modules[0].ownedPaths = ["wrong/**"];
  assert.throws(() => parseArchitectureDesign(prd(input)), error =>
    error.message === "ARCHITECTURE-DESIGN-FITNESS-MISMATCH"
      && error.field === "fitnessModel.modules[0].ownedPaths");
});
// C32 (Claude and Codex greenfields 2026-11-19): the inspect next action said only "repair its exact physical source", although the validator knew the field and the rule.
test("C32 the draft repair guidance carries the field, the rejected value and the path rule of the first refusal", () => {
  const input = design(); input.modules[0].ownedPaths[0] = "app/js/features/shopping*.js";
  let refusal = null;
  try { parseArchitectureDesign(prd(input)); } catch (error) { refusal = error; }
  assert.equal(refusal?.message, "ARCHITECTURE-DESIGN-PATH-INVALID");
  const guidance = architectureDraftRepairGuidance({ ok: false, code: refusal.message, field: refusal.field, expected: refusal.expected, rejectedValue: refusal.rejectedValue });
  assert.match(guidance, /^The draft PRD could not be safely read and bound to current authority/u);
  assert.match(guidance, /First refusal: modules\[0\]\.ownedPaths\[0\] \(app\/js\/features\/shopping\*\.js\) must be /u);
  assert.match(guidance, /no `\*`, `\?`/u, "the rule names the wildcard characters");
  assert.match(guidance, /owned prefix ending in \/\*\*/u, "the rule names the accepted prefix form");
  assert.equal(architectureDraftRepairGuidance({ ok: false, code: "ARCHITECTURE-DESIGN-PRD-UNAVAILABLE" }), "The draft PRD could not be safely read and bound to current authority; repair its exact physical source and inspect again before submission.");
});
test("fitness model sizeBudgets accepts positive integers, refuses others and is passed through unchanged (AC-108)", () => {
  const accepted = design();
  accepted.fitnessModel.sizeBudgets = { maxFileLines: 300, maxModuleLines: 1500 };
  const parsed = parseArchitectureDesign(prd(accepted));
  assert.deepEqual(parsed.fitnessModel.sizeBudgets, { maxFileLines: 300, maxModuleLines: 1500 });
  assert.deepEqual(JSON.parse(architectureDesignTargets(parsed).find(row => row.path === "architecture/fitness-model.json").bytes).sizeBudgets,
    { maxFileLines: 300, maxModuleLines: 1500 });
  const partial = design();
  partial.fitnessModel.sizeBudgets = { maxFileLines: 10 };
  assert.deepEqual(parseArchitectureDesign(prd(partial)).fitnessModel.sizeBudgets, { maxFileLines: 10 });
  for (const bad of [0, -1, 1.5, "500"]) {
    const input = design();
    input.fitnessModel.sizeBudgets = { maxFileLines: bad };
    assert.throws(() => parseArchitectureDesign(prd(input)), error => error.message === "ARCHITECTURE-DESIGN-FITNESS-MISMATCH", String(bad));
  }
  const unknownKey = design();
  unknownKey.fitnessModel.sizeBudgets = { maxFiles: 5 };
  assert.throws(() => parseArchitectureDesign(prd(unknownKey)), error => error.message === "ARCHITECTURE-DESIGN-FITNESS-MISMATCH");
  const without = JSON.parse(architectureDesignTargets(parseArchitectureDesign(prd(design()))).find(row => row.path === "architecture/fitness-model.json").bytes);
  assert.equal("sizeBudgets" in without, false);
});
function snapshot(root) {
  const result = {};
  function visit(directory, prefix = "") {
    for (const row of readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + row.name;
      if (row.isDirectory()) visit(join(directory, row.name), name + "/");
      else result[name] = readFileSync(join(directory, row.name), "utf8");
    }
  }
  visit(root); return result;
}
test("brownfield proposal is read-only, reports unknown inventory, and materializer refuses to invent approval", () => {
  const root = mkdtempSync(join(tmpdir(), "architecture-brownfield-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "existing.mjs"), "export const existing = true;\n");
    const before = snapshot(root);
    const proposal = generateAdoptionProposal(root);
    assert.equal(proposal.inventorySummary.moduleCount, 0);
    assert.deepEqual(proposal.inventorySummary.candidateModules, []);
    assert.deepEqual(proposal.stages[1].contracts, []);
    assert.equal(proposal.coverageClass, "unknown");
    assert.equal(materializeArchitectureDesign(root).ok, false);
    assert.deepEqual(snapshot(root), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function transactionFixture(run) {
  const root = actualAuthorityFixture({stage: "approved-unmaterialized"}).dir;
  try {
    mkdirSync(join(root, "architecture/map"), { recursive: true });
    mkdirSync(join(root, "project"), { recursive: true });
    for (const target of initialGreenfieldMapTargets("fresh")) writeFileSync(join(root, target.path), target.bytes);
    const lock = { ok: true, path: join(root, "project/pipeline-state.json.lock"), token: "architecture-test", ownerNonce: "transaction-test" };
    writeFileSync(lock.path, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: lock.token, ownerNonce: lock.ownerNonce, acquiredAtMs: 1 }));
    run({ rootDir: root, lock, targets: architectureDesignTargets(design()), validateAuthority: () => true });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test("materialization transaction restores exact scaffold after a partial staged write", () => transactionFixture(options => {
  const before = snapshot(options.rootDir);
  let writes = 0;
  const result = publishArchitectureDesignTargets({ ...options, io: { writeFileSync(fd, contents, encoding) {
    if (++writes === 2) { writeFileSync(fd, contents.slice(0, 17), encoding); throw new Error("injected-partial-write"); }
    writeFileSync(fd, contents, encoding);
  } } });
  assert.equal(result.status, "rolled-back");
  assert.equal(result.code, "injected-partial-write");
  assert.deepEqual(snapshot(options.rootDir), before);
}));
test("materialization transaction preserves a target raced by another writer and restores earlier outputs", () => transactionFixture(options => {
  const before = snapshot(options.rootDir);
  let writes = 0;
  const result = publishArchitectureDesignTargets({ ...options, io: { writeFileSync(fd, contents, encoding) {
    writeFileSync(fd, contents, encoding);
    if (++writes === 2) writeFileSync(join(options.rootDir, "architecture/map/application.md"), "foreign concurrent content\n");
  } } });
  assert.equal(result.status, "rolled-back");
  assert.match(result.code, /EEXIST/u);
  assert.deepEqual(snapshot(options.rootDir), { ...before, "architecture/map/application.md": "foreign concurrent content\n" });
}));
test("authority CAS change after first publication rolls back and a changed lock refuses all writes", () => transactionFixture(options => {
  const before = snapshot(options.rootDir);
  let checks = 0;
  const result = publishArchitectureDesignTargets({ ...options, validateAuthority: () => ++checks < 3 });
  assert.equal(result.status, "rolled-back");
  assert.equal(result.code, "ARCHITECTURE-DESIGN-AUTHORITY-CHANGED");
  assert.deepEqual(snapshot(options.rootDir), before);
  const blocked = publishArchitectureDesignTargets({ ...options, lock: { ...options.lock, ownerNonce: "another-owner" } });
  assert.equal(blocked.code, "ARCHITECTURE-DESIGN-LOCK-CHANGED");
  assert.deepEqual(snapshot(options.rootDir), before);
}));

// ---------- Operator hotfix 9: a brownfield repository needs no greenfield architecture design block at implementation entry ----------
// Defect (pre-hotfix): inspectArchitectureDesign (the implementation-entry projection) demanded the greenfield design block even when the
// repository never carried the fresh greenfield map scaffold, so an approved brownfield PRD without a block was refused with
// ARCHITECTURE-DESIGN-PACKAGE-REQUIRED while the draft-time inspector already exempted it. The new branch sits AFTER the lifecycle / PO-gate
// authority / continuity / approval checks, which a throwaway fixture cannot satisfy with real signatures. The repository's own module source
// is therefore staged into a temp directory with ONLY its five approval modules replaced by test-controlled stubs (every other import
// resolves to the repository counterpart; everything after those checks runs unmodified).

const HF9_LIB = fileURLToPath(new URL("./", import.meta.url));
const HF9_STUBS = new Map([
  ["./plan-spec-state-v2.mjs", "stub-lifecycle.mjs"], ["./po-gate-authority.mjs", "stub-authority.mjs"], ["./design-workflow-package.mjs", "stub-dwp.mjs"],
  ["./design-workflow-approval.mjs", "stub-dwa.mjs"], ["./critical-human-proof-policy.mjs", "stub-policy.mjs"],
]);
const HF9_STUB_SOURCES = {
  "controls.mjs": `export const controls = { lifecycle: { ok: true, status: "approved" }, authorityOk: true };\n`,
  "stub-lifecycle.mjs": `import { controls } from "./controls.mjs";\nexport function derivePlanLifecycle() { return controls.lifecycle; }\n`,
  "stub-authority.mjs": `import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nimport { controls } from "./controls.mjs";\nexport function validatePoGateAuthorityForRepository({ repoRoot }) {\n  if (!controls.authorityOk) return { ok: false, code: "TEST-AUTHORITY-REFUSED" };\n  const state = JSON.parse(readFileSync(join(repoRoot, "project", "pipeline-state.json"), "utf8"));\n  return { ok: true, value: state.planApproval.poGateAuthority };\n}\n`,
  "stub-dwp.mjs": `export function readDesignWorkflowPackageFromRepository() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\nexport function rereadApprovedDesignWorkflowPackage() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\n`,
  "stub-dwa.mjs": `export function verifyStoredDesignWorkflowPackageSignature() { return { ok: false, code: "TEST-DWA-UNUSED" }; }\n`,
  "stub-policy.mjs": `export function readCriticalHumanProofPolicy() { return { ok: false, code: "TEST-POLICY-UNUSED" }; }\n`,
};
const HF9_FEATURE = "feat-1";
const HF9_PLAN = "specs/f/prd.md";
const HF9_SPEC = "specs/f/spec.md";
const HF9_PRD_NO_BLOCK = "# Brownfield plan\n\nThis PRD carries no greenfield architecture design block.\n";
const HF9_SPEC_TEXT = "# Spec\n";
const HF9_NOT_REQUIRED = { ok: true, status: "not-required", required: false, scope: null };
const hf9Sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

let hf9Staged;
function hf9Load() {
  hf9Staged ??= (async () => {
    const stage = mkdtempSync(join(tmpdir(), "hf9-"));
    process.on("exit", () => { try { rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ } });
    for (const [file, source] of Object.entries(HF9_STUB_SOURCES)) writeFileSync(join(stage, file), source);
    const source = readFileSync(join(HF9_LIB, "architecture-design.mjs"), "utf8");
    const staged = source.replace(/(["'])(\.{1,2}\/[^"']+)\1/gu, (_match, quote, specifier) => {
      const target = HF9_STUBS.has(specifier) ? join(stage, HF9_STUBS.get(specifier)) : resolve(HF9_LIB, specifier);
      return `${quote}${pathToFileURL(target).href}${quote}`;
    });
    assert.equal(/["']\.{1,2}\/[^"']+["']/u.test(staged), false, "every relative reference of the module was rewritten");
    writeFileSync(join(stage, "architecture-design-staged.mjs"), staged);
    const { controls } = await import(pathToFileURL(join(stage, "controls.mjs")).href);
    const mod = await import(pathToFileURL(join(stage, "architecture-design-staged.mjs")).href);
    return { stage, controls, mod };
  })();
  return hf9Staged;
}

function hf9Design() {
  const module = { id: "application", responsibility: "Local application", nonResponsibilities: ["Network"], ownedPaths: ["src/**", "tests/**", "docs/contract.md"],
    publicContracts: ["docs/contract.md"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/application.test.mjs"], adrReferences: [] };
  return { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "docs/contract.md", "architecture/", "specs/"], rationale: "Explicit design scope" },
    modules: [module], implementationSurface: ["src/application.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "local", revision: 1,
      modules: [{ id: module.id, ownedPaths: module.ownedPaths, allowedDependencies: [], authorityEffects: [], verificationEntryPoints: module.verificationEntryPoints }],
      allowedBoundaryCrossings: [], antiFragmentationPolicy: { rejectTrivialFacades: true } },
    baseline: { schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [], ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 } } };
}

function hf9Put(root, relative, text) {
  const path = join(root, ...relative.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function hf9Fixture(stage, { block = false, scaffold = "none", receipt = false, staleContinuity = false, designInput = null } = {}) {
  // Real source writers establish neutral manifest/state selection; the five
  // original branch-test stubs below remain unchanged and are never DAB proof.
  const root = actualAuthorityFixture({stage: "presented"}).dir;
  for (const target of initialGreenfieldMapTargets("fresh")) unlinkSync(join(root, target.path));
  const prd = block ? `# Design\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(designInput ?? hf9Design())}\n\`\`\`\n` : HF9_PRD_NO_BLOCK;
  hf9Put(root, HF9_PLAN, prd);
  hf9Put(root, HF9_SPEC, HF9_SPEC_TEXT);
  hf9Put(root, "project/pipeline-state.json", JSON.stringify({
    activeFeature: { id: HF9_FEATURE, planPath: HF9_PLAN },
    planApproval: { poGateAuthority: { planPath: HF9_PLAN, specPath: HF9_SPEC } },
    continuity: { featureId: HF9_FEATURE, authority: { prd: { path: HF9_PLAN, sha256: staleContinuity ? "0".repeat(64) : hf9Sha(prd) }, spec: { path: HF9_SPEC, sha256: hf9Sha(HF9_SPEC_TEXT) } } },
  }, null, 2));
  const [index, inventory] = initialGreenfieldMapTargets("fresh");
  const edited = (target) => ({ ...target, bytes: `${target.bytes}\n<!-- brownfield edit -->\n` });
  const written = { none: [], exact: [index, inventory], "both-edited": [edited(index), edited(inventory)], "index-only-edited": [edited(index)], "index-exact-no-inventory": [index], "inventory-only": [inventory] }[scaffold];
  for (const target of written) hf9Put(root, target.path, target.bytes);
  if (receipt) hf9Put(root, "architecture/design-materialization.json", "{}\n");
  return { root, planPath: HF9_PLAN, prdSha: hf9Sha(prd) };
}

test("hotfix 9: a brownfield repository (no greenfield scaffold) with a valid approval needs no design block at implementation entry", async () => {
  const { stage, mod } = await hf9Load();
  for (const block of [false, true]) {
    const fixture = hf9Fixture(stage, { block, scaffold: "none" });
    // pre-hotfix, without a block: { ok: false, code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED" }
    assert.deepEqual(mod.inspectArchitectureDesign(fixture.root, HF9_PLAN, {}), HF9_NOT_REQUIRED, `block=${block}`);
  }
});

test("hotfix 9: the not-required branch never bypasses an earlier lifecycle, authority or continuity check", async () => {
  const { stage, controls, mod } = await hf9Load();
  const fixture = hf9Fixture(stage, { scaffold: "none" });
  assert.deepEqual(mod.inspectArchitectureDesign(fixture.root, null, {}), HF9_NOT_REQUIRED, "positive control");
  controls.lifecycle = { ok: false, code: "TEST-LIFECYCLE" };
  try { assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).code, "ARCHITECTURE-DESIGN-APPROVAL-STALE"); }
  finally { controls.lifecycle = { ok: true, status: "approved" }; }
  controls.authorityOk = false;
  try { assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).code, "DWP-FINAL-APPROVAL-STATE"); }
  finally { controls.authorityOk = true; }
  const stale = hf9Fixture(stage, { scaffold: "none", staleContinuity: true });
  assert.equal(mod.inspectArchitectureDesign(stale.root, null, {}).code, "ARCHITECTURE-DESIGN-CONTINUITY-STALE");
  assert.deepEqual(mod.inspectArchitectureDesign(fixture.root, null, {}), HF9_NOT_REQUIRED, "positive control again");
});

test("hotfix 9: greenfield stays strict (byte-exact fresh scaffold still requires the design block) and a receipt is never exempted", async () => {
  const { stage, mod } = await hf9Load();
  const missing = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: false, scaffold: "exact" }).root, HF9_PLAN, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.status, "design-required");
  assert.equal(missing.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  assert.equal(missing.prdPath, HF9_PLAN);
  const valid = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "exact" }).root, HF9_PLAN, {});
  assert.equal(valid.ok, true);
  assert.equal(valid.status, "materialization-required");
  const noBlockWithReceipt = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: false, scaffold: "none", receipt: true }).root, HF9_PLAN, {});
  assert.equal(noBlockWithReceipt.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", "a materialization receipt disables the exemption");
  const blockWithReceipt = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "none", receipt: true }).root, HF9_PLAN, {});
  assert.equal(blockWithReceipt.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
});

test("hotfix 9: implementation entry applies the same applicability predicate as the draft inspector (edited scaffold exempt, partial scaffold fails closed)", async () => {
  const { stage, mod } = await hf9Load();
  for (const scaffold of ["both-edited", "index-only-edited"]) {
    const fixture = hf9Fixture(stage, { scaffold });
    assert.deepEqual(mod.inspectArchitectureDesign(fixture.root, HF9_PLAN, {}), HF9_NOT_REQUIRED, scaffold);
    assert.deepEqual(mod.inspectArchitectureDesignDraft({ rootDir: fixture.root, planPath: fixture.planPath, expectedPlanSha256: fixture.prdSha }), { ok: true, required: false }, scaffold);
  }
  for (const scaffold of ["index-exact-no-inventory", "inventory-only"]) {
    const fixture = hf9Fixture(stage, { scaffold });
    const entry = mod.inspectArchitectureDesign(fixture.root, HF9_PLAN, {});
    const draft = mod.inspectArchitectureDesignDraft({ rootDir: fixture.root, planPath: fixture.planPath, expectedPlanSha256: fixture.prdSha });
    assert.equal(entry.ok, false, scaffold);
    assert.match(entry.code, /ENOENT/u, scaffold);
    assert.equal(entry.code, draft.code, scaffold);
  }
});

test("hotfix 9: materializeArchitectureDesign returns the not-required result unchanged and writes nothing for a brownfield repository", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = hf9Fixture(stage, { scaffold: "none" });
  const lockPath = join(fixture.root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  const before = snapshot(fixture.root);
  const result = mod.materializeArchitectureDesign(fixture.root, { lock: { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" } });
  assert.deepEqual(result, HF9_NOT_REQUIRED);
  assert.deepEqual(snapshot(fixture.root), before);
});

// --- C18-12 (AC-241): the scope-mismatch refusal names the required paths the approved scope does not cover ---
test("C18-12: ARCHITECTURE-DESIGN-SCOPE-MISMATCH names each uncovered required path; code and condition are unchanged", async () => {
  const { stage, mod } = await hf9Load();
  const narrow = hf9Design();
  narrow.disposition.scope = ["src/", "tests/", "docs/contract.md", "specs/"];
  const refused = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "exact", designInput: narrow }).root, HF9_PLAN, {});
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");
  assert.equal(refused.field, "disposition.scope");
  for (const path of ["architecture/map/index.md", "architecture/fitness-model.json", "architecture/baseline.json"]) assert.match(refused.expected, new RegExp(path.replace(/\./gu, "\\.")), path);
  assert.doesNotMatch(refused.expected, /specs\/f\/prd\.md/u, "a covered path is not named");
  assert.doesNotMatch(refused.expected, /src\/application\.mjs/u, "a covered implementation-surface path is not named");

  const surface = hf9Design();
  surface.disposition.scope = ["tests/", "docs/contract.md", "architecture/", "specs/"];
  const bySurface = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "exact", designInput: surface }).root, HF9_PLAN, {});
  assert.equal(bySurface.code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");
  assert.match(bySurface.expected, /src\/application\.mjs/u);

  const byTask = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "exact" }).root, "other/task.md", {});
  assert.equal(byTask.code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");
  assert.match(byTask.expected, /other\/task\.md/u);

  const ok = mod.inspectArchitectureDesign(hf9Fixture(stage, { block: true, scaffold: "exact" }).root, HF9_PLAN, {});
  assert.equal(ok.status, "materialization-required", "a fully covering scope still passes");
});

// --- C18-12 follow-up (candidate 19): the same rule runs on the draft, before the PO is asked to sign ---
test("C18-12 follow-up: the draft inspection refuses a scope that misses required paths, with the same detail, before any signature", async () => {
  const { stage, mod } = await hf9Load();
  const narrow = hf9Design();
  narrow.disposition.scope = ["src/", "tests/", "docs/contract.md", "specs/"];
  const fixture = hf9Fixture(stage, { block: true, scaffold: "exact", designInput: narrow });
  const draft = mod.inspectArchitectureDesignDraft({ rootDir: fixture.root, planPath: fixture.planPath, expectedPlanSha256: fixture.prdSha });
  assert.equal(draft.ok, false);
  assert.equal(draft.required, true);
  assert.equal(draft.code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");
  assert.equal(draft.field, "disposition.scope");
  for (const path of ["architecture/map/index.md", "architecture/fitness-model.json", "architecture/baseline.json"]) assert.match(draft.expected, new RegExp(path.replace(/\./gu, "\\.")), path);
  assert.doesNotMatch(draft.expected, /src\/application\.mjs/u, "a covered implementation-surface path is not named");

  const good = hf9Fixture(stage, { block: true, scaffold: "exact" });
  const accepted = mod.inspectArchitectureDesignDraft({ rootDir: good.root, planPath: good.planPath, expectedPlanSha256: good.prdSha });
  assert.equal(accepted.ok, true, "a fully covering scope still passes the draft");
  assert.equal(accepted.required, true);
});

// --- W7: a module declared kind "documentation" with only non-executable owned paths needs no verification entry point (D9) ---
import { loadMapBundle } from "../scripts/module-inventory.mjs";
function docDesign(ownedPaths = ["docs/guide/**", "README.md"]) {
  const input = design();
  input.modules = [{ id: "handbook", kind: "documentation", responsibility: "Written guidance", nonResponsibilities: ["Code"],
    ownedPaths, publicContracts: ["docs/guide/index.md"], allowedDependencies: [], authorityEffects: [],
    verificationEntryPoints: [], adrReferences: [] }];
  input.implementationSurface = ["docs/guide/index.md"];
  input.disposition.scope = ["docs/", "README.md", "architecture/", "specs/"];
  delete input.fitnessModel.modules;
  return input;
}
test("W7 documentation module: empty entry points and docs paths are valid in the design and clean in class 6", () => {
  const parsed = parseArchitectureDesign(prd(docDesign()));
  assert.equal(parsed.fitnessModel.modules[0].kind, "documentation");
  assert.deepEqual(parsed.fitnessModel.modules[0].verificationEntryPoints, []);
  const root = mkdtempSync(join(tmpdir(), "architecture-doc-module-"));
  try {
    for (const target of architectureDesignTargets(parsed).filter((row) => row.path.startsWith("architecture/map/"))) {
      mkdirSync(join(root, "architecture/map"), { recursive: true });
      writeFileSync(join(root, target.path), target.bytes);
    }
    mkdirSync(join(root, "docs/guide"), { recursive: true });
    writeFileSync(join(root, "docs/guide/index.md"), "# Guide\n");
    writeFileSync(join(root, "README.md"), "# Readme\n");
    // The rendered concept file carries the declaration and validates against the schema (kind is optional, enum documentation).
    const concept = readFileSync(join(root, "architecture/map/handbook.md"), "utf8");
    assert.match(concept, /^kind: "documentation"$/mu);
    const bundle = loadMapBundle(root);
    assert.deepEqual(bundle.errors, []);
    assert.ok(bundle.modules.some((module) => module.id === "handbook"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("W7 documentation module: an executable owned path is refused with the typed code naming the path", () => {
  for (const [paths, field] of [[["src/**"], "modules[0].ownedPaths[0]"], [["docs/**", "scripts/run.mjs"], "modules[0].ownedPaths[1]"],
    [["docs/**", "tests/a.mjs"], "modules[0].ownedPaths[1]"]]) {
    assert.throws(() => parseArchitectureDesign(prd(docDesign(paths))), error =>
      error.message === "ARCHITECTURE-DESIGN-DOC-MODULE-INVALID" && error.field === field && typeof error.expected === "string");
  }
  for (const [ok, surface] of [[["docs/**"], "docs/x.md"], [["notes/a.txt", "x/b.rst", "c.adoc", "d.mdx"], "notes/a.txt"]]) {
    assert.doesNotThrow(() => parseArchitectureDesign(prd({ ...docDesign(ok), implementationSurface: [surface] })));
  }
});
test("W7 documentation module: without the declaration an empty entry point list stays refused, and an unknown kind is refused", () => {
  const plain = docDesign(); delete plain.modules[0].kind;
  assert.throws(() => parseArchitectureDesign(prd(plain)), error => error.message === "ARCHITECTURE-DESIGN-MODULE-INVALID");
  const odd = docDesign(); odd.modules[0].kind = "other";
  assert.throws(() => parseArchitectureDesign(prd(odd)), error => error.message === "ARCHITECTURE-DESIGN-MODULE-INVALID");
});
test("live greenfield: one refusal names every invalid module and every reason, each with its repair", () => {
  const input = docDesign(); delete input.modules[0].kind;
  input.modules.push({ ...input.modules[0], id: "Bad_Id", responsibility: "  ", kind: "documentation" });
  input.modules.push({ ...input.modules[0], id: input.modules[0].id, verificationEntryPoints: ["tests/a.test.mjs"] });
  assert.throws(() => parseArchitectureDesign(prd(input)), error => {
    assert.equal(error.message, "ARCHITECTURE-DESIGN-MODULE-INVALID");
    assert.equal(error.field, "modules[0]");
    assert.match(error.expected, /modules\[0\] \([^)]*\): verificationEntryPoints is empty, name at least one test file/u);
    assert.match(error.expected, /modules\[1\] \(Bad_Id\): id must be lowercase[^|]*responsibility is empty/u);
    assert.match(error.expected, /modules\[2\] \([^)]*\): this id is used by an earlier module/u);
    return true;
  });
});
test("W7 documentation module: kind absent leaves the derived rows byte-identical, and an explicit row must match kind", () => {
  const input = design(); delete input.fitnessModel.modules;
  const rows = parseArchitectureDesign(prd(input)).fitnessModel.modules;
  assert.equal(Object.hasOwn(rows[0], "kind"), false);
  assert.equal(JSON.stringify(rows), JSON.stringify([{ id: "application", ownedPaths: ["src/**", "tests/**", "docs/contract.md"],
    allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/application.test.mjs"] }]));
  const doc = docDesign();
  const derived = parseArchitectureDesign(prd(doc)).fitnessModel.modules;
  doc.fitnessModel.modules = structuredClone(derived);
  assert.doesNotThrow(() => parseArchitectureDesign(prd(doc)));
  delete doc.fitnessModel.modules[0].kind;
  assert.throws(() => parseArchitectureDesign(prd(doc)), error => error.message === "ARCHITECTURE-DESIGN-FITNESS-MISMATCH");
});

// ---------- C19-F1: a closed predecessor's receipt is accepted for the next feature when the design and every target digest are equal ----------
function f1Fixture(stage, { closed = true, edit = receipt => receipt, rawReceipt = null, driftTarget = false } = {}) {
  const fixture = hf9Fixture(stage, { block: true, scaffold: "none", receipt: true });
  const input = parseArchitectureDesign(readFileSync(join(fixture.root, HF9_PLAN), "utf8"));
  const targets = architectureDesignTargets(input);
  for (const target of targets) hf9Put(fixture.root, target.path, driftTarget ? `${target.bytes}\ndrift\n` : target.bytes);
  const base = { schema: "pipeline.architecture-design-materialization.v1", featureId: "feat-0", planPath: "specs/old/prd.md",
    planSha256: "a".repeat(64), specSha256: "b".repeat(64), designSha256: hf9Sha(`${JSON.stringify(input, null, 2)}\n`),
    targets: targets.map(target => ({ path: target.path, sha256: hf9Sha(target.bytes) })) };
  hf9Put(fixture.root, "architecture/design-materialization.json", rawReceipt ?? `${JSON.stringify(edit(base, fixture), null, 2)}\n`);
  const statePath = join(fixture.root, "project/pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  state.closedFeatures = closed ? [{ id: "feat-0", planPath: "specs/old/prd.md", closedAt: "2026-01-01T00:00:00.000Z", forCommit: null }] : [];
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return { ...fixture, base };
}

test("C19-F1: a closed predecessor's receipt with an equal design and equal target digests is accepted and names the predecessor", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = f1Fixture(stage);
  const result = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(result.ok, true, result.code);
  assert.equal(result.status, "materialized");
  assert.deepEqual(result.inheritedFrom, { featureId: "feat-0", planPath: "specs/old/prd.md", designSha256: fixture.base.designSha256 });
  assert.equal(result.receipt.featureId, HF9_FEATURE, "the returned receipt stays the one for the current feature");
  assert.equal(JSON.parse(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")).featureId, "feat-0", "nothing is rewritten");
});

test("C19-F1: an open or unknown predecessor, a different design or any target digest difference, or an unparseable receipt keeps ARCHITECTURE-DESIGN-RECEIPT-STALE", async () => {
  const { stage, mod } = await hf9Load();
  const stale = (options, label) => assert.equal(mod.inspectArchitectureDesign(f1Fixture(stage, options).root, null, {}).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", label);
  stale({ closed: false }, "predecessor not closed");
  stale({ edit: r => ({ ...r, targets: [{ ...r.targets[0], sha256: "c".repeat(64) }, ...r.targets.slice(1)] }) }, "one target digest differs");
  stale({ edit: r => ({ ...r, designSha256: "d".repeat(64) }) }, "design digest differs");
  stale({ edit: r => ({ ...r, schema: "pipeline.other.v1" }) }, "schema differs");
  stale({ edit: r => ({ ...r, featureId: HF9_FEATURE }) }, "the active feature's own receipt must be byte-equal");
  stale({ rawReceipt: "{not json" }, "not valid JSON");
});

test("C19-F1: an accepted predecessor receipt does not relax the target drift check, and the exact receipt of the active feature has no inheritedFrom", async () => {
  const { stage, mod } = await hf9Load();
  assert.equal(mod.inspectArchitectureDesign(f1Fixture(stage, { driftTarget: true }).root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT");
  const fixture = f1Fixture(stage, { edit: (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: f.prdSha, specSha256: hf9Sha(HF9_SPEC_TEXT) }) });
  const exact = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(exact.status, "materialized");
  assert.equal(Object.hasOwn(exact, "inheritedFrom"), false);
});

// Live on native Windows, 2026-11-10: after a reopened design got its new signature, the first materialization's receipt could only be answered with another reopen.
test("a reopened and newly approved design refreshes its own receipt over the recorded bytes, and nothing else does", async () => {
  const { stage, mod } = await hf9Load();
  const own = (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: "a".repeat(64), specSha256: hf9Sha(HF9_SPEC_TEXT) });
  const fixture = f1Fixture(stage, { edit: own });
  const result = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(result.status, "materialization-required", result.code);
  assert.ok(result.targets.every(target => /^[0-9a-f]{64}$/u.test(target.preimageSha256)), "every existing target is bound to its recorded bytes");
  assert.equal(result.receiptPreimageSha256, hf9Sha(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")));
  const lockPath = join(fixture.root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  const published = mod.materializeArchitectureDesign(fixture.root, { lock: { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" } });
  assert.equal(published.status, "materialized", published.code);
  assert.equal(JSON.parse(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")).planSha256, fixture.prdSha, "the receipt now names the newly approved plan");
  assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).status, "materialized", "the refresh is settled, not repeated");

  assert.equal(mod.inspectArchitectureDesign(f1Fixture(stage, { edit: own, driftTarget: true }).root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "a hand-edited target is not silently replaced");
  const unchangedSources = (r, f) => ({ ...own(r, f), planSha256: f.prdSha, designSha256: "d".repeat(64) });
  assert.equal(mod.inspectArchitectureDesign(f1Fixture(stage, { edit: unchangedSources }).root, null, {}).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", "with unchanged plan and Spec a differing receipt was edited");

  const orphan = "architecture/map/removed-module.md";
  const withOrphan = f1Fixture(stage, { edit: (r, f) => ({ ...own(r, f), targets: [...r.targets, { path: orphan, sha256: "e".repeat(64) }] }) });
  hf9Put(withOrphan.root, orphan, "old module\n");
  const refused = mod.inspectArchitectureDesign(withOrphan.root, null, {});
  assert.equal(refused.code, "ARCHITECTURE-DESIGN-TARGET-REMOVED");
  assert.deepEqual(refused.rejectedValue, [orphan], "the refusal names the file the new design dropped");
  unlinkSync(join(withOrphan.root, orphan));
  assert.equal(mod.inspectArchitectureDesign(withOrphan.root, null, {}).status, "materialization-required", "once the file is gone the refresh proceeds");
});

// K-13 (PO tile 2026-11-11): a follow-up epic adds modules to the design a closed epic materialized. Only an addition is accepted; the closed predecessor's plan must still be the one
// its receipt names, every predecessor module must be in the new design (unchanged but for growth, see the test below), and each recorded target must still hold its recorded bytes.
const k13Module = (id, over = {}) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: ["Network"], ownedPaths: [`src/${id}.mjs`], publicContracts: [`src/${id}.mjs`],
  allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [], ...over });
function k13Design(modules) {
  const base = hf9Design(); const { modules: _omitted, ...fitnessModel } = base.fitnessModel;
  return { ...base, modules, implementationSurface: modules.map((module) => module.ownedPaths[0]), fitnessModel };
}
function k13Fixture(stage, { closed = true, discarded = false, current = [k13Module("engine"), k13Module("shell")], earlier = [k13Module("engine")], editPlan = false, driftTarget = false } = {}) {
  const fixture = hf9Fixture(stage, { block: true, scaffold: "none", receipt: true, designInput: k13Design(current) });
  const oldPrd = `# Design\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(k13Design(earlier))}\n\`\`\`\n`;
  hf9Put(fixture.root, "specs/old/prd.md", editPlan ? `${oldPrd}\nedited after the close\n` : oldPrd);
  const oldInput = parseArchitectureDesign(oldPrd); const oldTargets = architectureDesignTargets(oldInput);
  for (const target of oldTargets) hf9Put(fixture.root, target.path, driftTarget ? `${target.bytes}\ndrift\n` : target.bytes);
  const receipt = { schema: "pipeline.architecture-design-materialization.v1", featureId: "feat-0", planPath: "specs/old/prd.md", planSha256: hf9Sha(oldPrd), specSha256: "b".repeat(64),
    designSha256: hf9Sha(`${JSON.stringify(oldInput, null, 2)}\n`), targets: oldTargets.map((target) => ({ path: target.path, sha256: hf9Sha(target.bytes) })) };
  hf9Put(fixture.root, "architecture/design-materialization.json", `${JSON.stringify(receipt, null, 2)}\n`);
  const statePath = join(fixture.root, "project/pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  state.closedFeatures = closed ? [{ id: "feat-0", planPath: "specs/old/prd.md", closedAt: "2026-01-01T00:00:00.000Z", forCommit: null }] : [];
  // discard-feature writes the feature to discardedFeatures (never to closedFeatures) with these fields.
  if (discarded) state.discardedFeatures = [{ id: "feat-0", planPath: "specs/old/prd.md", phaseAtDiscard: "implementation", discardedAt: "2026-01-01T00:00:00.000Z", discardedBy: "the PO", reason: "damaged Critic course", forCommit: null }];
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return { ...fixture, receipt };
}

test("K-13: a follow-up design that only adds a module extends the closed predecessor's materialization over the recorded bytes and publishes", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = k13Fixture(stage);
  const result = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(result.status, "materialization-required", result.code);
  assert.deepEqual(result.extendsClosedFeature, { featureId: "feat-0", planPath: "specs/old/prd.md", designSha256: fixture.receipt.designSha256 });
  const recorded = new Set(fixture.receipt.targets.map((target) => target.path));
  assert.ok(result.targets.filter((target) => recorded.has(target.path)).every((target) => /^[0-9a-f]{64}$/u.test(target.preimageSha256)), "every recorded target is bound to its recorded bytes");
  const added = result.targets.filter((target) => !recorded.has(target.path));
  assert.ok(added.some((target) => target.path === "architecture/map/shell.md") && added.every((target) => target.preimageSha256 === undefined), "the new module's file is a creation, not a replacement");
  assert.equal(result.receiptPreimageSha256, hf9Sha(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")));
  const lockPath = join(fixture.root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  const published = mod.materializeArchitectureDesign(fixture.root, { lock: { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" } });
  assert.equal(published.status, "materialized", published.code);
  const stored = JSON.parse(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8"));
  assert.equal(stored.featureId, HF9_FEATURE, "the receipt now names the follow-up feature");
  assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).status, "materialized", "the extension is settled, not repeated");
});

test("K-13: removing or changing a predecessor module, an open predecessor, an edited predecessor plan or a drifted target keeps the refusal", async () => {
  const { stage, mod } = await hf9Load();
  const refused = (options, label, code = "ARCHITECTURE-DESIGN-RECEIPT-STALE") => assert.equal(mod.inspectArchitectureDesign(k13Fixture(stage, options).root, null, {}).code, code, label);
  refused({ current: [k13Module("shell")] }, "the predecessor module is gone");
  refused({ current: [k13Module("engine", { responsibility: "another job" }), k13Module("shell")] }, "the predecessor module changed");
  refused({ closed: false }, "the predecessor is not closed");
  refused({ editPlan: true }, "the predecessor's plan is not the one its receipt names");
  refused({ driftTarget: true }, "a recorded target no longer holds its recorded bytes", "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT");
});

// C30d (Codex greenfield, 2026-11-16): the recovery of a damaged Critic course is the PO's discard and a successor feature with its own signed plan. The receipt the discarded feature left
// is bound to its id and plan path, and the discard writes discardedFeatures, so neither the refresh of the same feature nor the inheritance of a closed one applied: the successor was
// stuck on ARCHITECTURE-DESIGN-RECEIPT-STALE although its design was signed and verified. The whole sequence: materialized design, discard, successor, signed plan, materialization, entry.
test("C30d: the successor of a DISCARDED feature materializes its signed design over the recorded bytes, including a changed ownership, and the receipt then names the successor", async () => {
  const { stage, mod } = await hf9Load();
  const widened = [k13Module("engine", { ownedPaths: ["src/engine.mjs", "src/more.mjs"] }), k13Module("shell")];
  const fixture = k13Fixture(stage, { closed: false, discarded: true, current: widened });
  const result = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(result.status, "materialization-required", result.code);
  assert.deepEqual(result.supersedesDiscardedFeature, { featureId: "feat-0", planPath: "specs/old/prd.md", designSha256: fixture.receipt.designSha256 });
  assert.equal(Object.hasOwn(result, "extendsClosedFeature"), false, "a discard is not a close");
  const recorded = new Set(fixture.receipt.targets.map((target) => target.path));
  assert.ok(result.targets.filter((target) => recorded.has(target.path)).every((target) => /^[0-9a-f]{64}$/u.test(target.preimageSha256)), "every recorded target is replaced only over its recorded bytes");
  assert.equal(result.receiptPreimageSha256, hf9Sha(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")));
  const lockPath = join(fixture.root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  const published = mod.materializeArchitectureDesign(fixture.root, { lock: { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" } });
  assert.equal(published.status, "materialized", published.code);
  assert.equal(JSON.parse(readFileSync(join(fixture.root, "architecture/design-materialization.json"), "utf8")).featureId, HF9_FEATURE, "the receipt now names the successor");
  const settled = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(settled.status, "materialized", "the recovery is settled, not repeated");
  assert.equal(Object.hasOwn(settled, "supersedesDiscardedFeature"), false);
});

test("C30d: a discarded predecessor with the equal design is inherited like a closed one", async () => {
  const { stage, mod } = await hf9Load();
  const result = mod.inspectArchitectureDesign(k13Fixture(stage, { closed: false, discarded: true, current: [k13Module("engine")] }).root, null, {});
  assert.equal(result.status, "materialized", result.code);
  assert.equal(result.inheritedFrom.featureId, "feat-0");
});

test("C30d: independent drift, an edited predecessor plan, and a predecessor that is neither closed nor discarded stay refused", async () => {
  const { stage, mod } = await hf9Load();
  const widened = [k13Module("engine", { ownedPaths: ["src/engine.mjs", "src/more.mjs"] }), k13Module("shell")];
  const refused = (options, label, code = "ARCHITECTURE-DESIGN-RECEIPT-STALE") => assert.equal(mod.inspectArchitectureDesign(k13Fixture(stage, { closed: false, current: widened, ...options }).root, null, {}).code, code, label);
  refused({ discarded: true, driftTarget: true }, "a recorded target no longer holds its recorded bytes", "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT");
  refused({ discarded: true, editPlan: true }, "the discarded predecessor's plan is not the one its receipt names");
  refused({ discarded: false }, "an open predecessor (in neither list) is no lineage");
  // the receipt of a discarded feature on the closed route still needs the additive rule: a closed predecessor does not gain the ownership change
  refused({ closed: true }, "a CLOSED predecessor may still only be extended additively");
  // a dropped module whose file still exists is named, not silently kept
  const dropped = mod.inspectArchitectureDesign(k13Fixture(stage, { closed: false, discarded: true, current: [k13Module("shell")] }).root, null, {});
  assert.equal(dropped.code, "ARCHITECTURE-DESIGN-TARGET-REMOVED");
});

// Consumer finding on the first build (2026-11-11): a module that owns the pages must gain a dependency on every new module, so a predecessor module may GROW in exactly three lists.
test("K-13: a predecessor module may grow its dependencies, contracts and test entry points, nothing else, and growth never closes a loop", async () => {
  const { stage, mod } = await hf9Load();
  const status = (options) => mod.inspectArchitectureDesign(k13Fixture(stage, options).root, null, {});
  const grown = status({ current: [k13Module("engine", { allowedDependencies: ["shell"], publicContracts: ["src/engine.mjs", "src/engine-api.mjs"], verificationEntryPoints: ["tests/engine.test.mjs", "tests/engine-more.test.mjs"] }), k13Module("shell")] });
  assert.equal(grown.status, "materialization-required", grown.code);
  assert.equal(grown.extendsClosedFeature.featureId, "feat-0");
  const refused = (current, label) => assert.equal(status({ current }).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", label);
  refused([k13Module("engine", { ownedPaths: ["src/engine.mjs", "src/more.mjs"] }), k13Module("shell")], "a predecessor module may not take over more paths");
  refused([k13Module("engine", { authorityEffects: ["writes-files"] }), k13Module("shell")], "a predecessor module may not gain an authority effect");
  refused([k13Module("engine", { publicContracts: ["src/engine-api.mjs"] }), k13Module("shell")], "an earlier contract may not be dropped");
  refused([k13Module("engine", { verificationEntryPoints: ["tests/other.test.mjs"] }), k13Module("shell")], "an earlier test entry point may not be dropped");
  refused([k13Module("engine", { allowedDependencies: ["shell"] }), k13Module("shell", { allowedDependencies: ["engine"] })], "growth that closes a loop is refused");
  refused([k13Module("engine", { allowedDependencies: ["engine"] }), k13Module("shell")], "a module may not depend on itself");
});

// --- G20-65 (AC-108): a module that owns no admissible check is reported at design time, before the PO signs, with the move that repairs it ---
// Measured in the Claude greenfield on candidate 20c: the module user-guide owned two documents and its test belonged to module shell; the dispatch
// route refused every check only after the design was signed.
function g2065Design(over = {}) {
  const base = hf9Design();
  const module = (id, ownedPaths, verificationEntryPoints, extra = {}) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: ["Network"], ownedPaths,
    publicContracts: [ownedPaths.find((path) => !path.includes("*"))], allowedDependencies: [], authorityEffects: [], verificationEntryPoints, adrReferences: [], ...extra });
  const modules = over.modules ?? [module("engine", ["src/engine.mjs"], ["tests/engine.test.mjs"]), module("shell", ["tests/**", "src/shell.mjs"], ["tests/shell.test.mjs"])];
  const { modules: _omitted, ...fitnessModel } = base.fitnessModel;
  return { ...base, modules, implementationSurface: over.implementationSurface ?? ["src/engine.mjs", "src/shell.mjs"], fitnessModel };
}

test("G20-65: the draft inspection reports a module whose only test is owned by another module, naming the module and the move, before any signature", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = hf9Fixture(stage, { block: true, scaffold: "exact", designInput: g2065Design() });
  const draft = mod.inspectArchitectureDesignDraft({ rootDir: fixture.root, planPath: fixture.planPath, expectedPlanSha256: fixture.prdSha });
  assert.equal(draft.ok, false, JSON.stringify(draft));
  assert.equal(draft.required, true);
  assert.equal(draft.code, "ARCHITECTURE-DESIGN-MODULE-NO-CHECK");
  assert.equal(draft.field, "modules[0].verificationEntryPoints");
  assert.match(draft.expected, /engine/u);
  assert.match(draft.expected, /tests\/engine\.test\.mjs/u, "the test that module shell owns is named");
  assert.match(draft.expected, /move|own/u);
  assert.match(draft.expected, /documentation/u, "the documentation-only alternative is named");
  assert.equal(draft.rejectedValue, "engine");
});

test("G20-65: a module is admissible by an own test, an unowned test, an owned directory, documentation only, or a registered command", async () => {
  const { stage, mod } = await hf9Load();
  const module = (id, ownedPaths, verificationEntryPoints, extra = {}) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths, publicContracts: [ownedPaths[0]],
    allowedDependencies: [], authorityEffects: [], verificationEntryPoints, adrReferences: [], ...extra });
  const none = (modules, options) => mod.modulesWithoutAdmissibleCheck(modules, options).map((entry) => entry.id);
  assert.deepEqual(none([module("a", ["src/a.mjs", "tests/a.test.mjs"], ["tests/a.test.mjs"])]), [], "an owned test file");
  assert.deepEqual(none([module("a", ["src/a.mjs"], ["tests/a.test.mjs"])]), [], "a test no module owns can be created by the dispatch (not a crossing)");
  assert.deepEqual(none([module("a", ["src/a/**"], [])]), [], "an owned directory can hold the module's own test");
  assert.deepEqual(none([module("guide", ["app/GUIDE.txt", "docs/manual-checklist.md"], [], { kind: "documentation" })]), [], "documentation only");
  assert.deepEqual(none([module("guide", ["app/GUIDE.txt"], ["tests/guide.test.mjs"]), module("shell", ["tests/**"], ["tests/shell.test.mjs"])]), [], "documentation-only is judged by the owned paths, not by the declared kind or by the test of another module");
  assert.deepEqual(none([module("mixed", ["src/a.mjs", "docs/a.md"], ["tests/a.test.mjs"]), module("shell", ["tests/**"], ["tests/shell.test.mjs"])]), ["mixed"], "one code path makes the module a code module");
  assert.deepEqual(none([module("a", ["src/a.mjs"], ["tests/a.test.mjs"]), module("shell", ["tests/**"], ["tests/s.test.mjs"])]), ["a"]);
  assert.deepEqual(none([module("a", ["src/a.mjs"], ["tests/a.test.mjs"]), module("shell", ["tests/**"], ["tests/s.test.mjs"])], { registeredCommands: true }), [], "a registered verifyImpact command is an admissible check for every module");
  assert.deepEqual(none([module("a", ["src/a.mjs"], ["src/a.mjs"]), module("b", ["src/b.mjs"], ["tests/b.test.mjs"])]), ["a"], "an entry point that is not a test file is no check");
});

test("G20-65: the document suffix set of the check validator equals the one of the design validator", async () => {
  const { mod } = await hf9Load();
  const { DOCUMENT_CHECK_FILE } = await import("./native-goldfish-host-return.mjs");
  assert.equal(DOCUMENT_CHECK_FILE.source, mod.DOCUMENT_OWNED_FILE.source, "the two copies of the document suffix set must not drift");
});

// C31-M3 (L11, AC-112): materialize-architecture writes the baseline boundary policy of the non-module path classes in the same step, so the tree does not change later.
const M3_POLICY = "architecture/boundary-policy.json";
const m3Lock = (root) => {
  const lockPath = join(root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  return { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" };
};
function m3Design(ownedPaths) {
  const input = hf9Design();
  input.modules[0].ownedPaths = ownedPaths;
  input.fitnessModel.modules[0].ownedPaths = ownedPaths;
  return input;
}

test("M3-06 a fresh materialization writes the baseline policy with the map, as part of the same publication, and the boundary check then passes", async () => {
  const { stage, mod } = await hf9Load();
  const { checkArchitectureBoundaries } = await import("../scripts/architecture-boundary-check.mjs");
  const fixture = hf9Fixture(stage, { block: true, scaffold: "exact" });
  const inventory = mod.inspectArchitectureMaterializationTargets(fixture.root, {});
  assert.equal(inventory.ok, true, inventory.code);
  assert.ok(inventory.targets.some((target) => target.path === M3_POLICY), "the policy is a publication target of the step");
  assert.ok(inventory.sealedTargets.some((target) => target.path === M3_POLICY), "and is declared with the sealed targets of the companion route");
  assert.equal(inventory.inspected.receipt.targets.some((target) => target.path === M3_POLICY), false, "the receipt digests the design, not the policy: a later policy edit is never artifact drift");
  const published = mod.materializeArchitectureDesign(fixture.root, { lock: m3Lock(fixture.root) });
  assert.equal(published.status, "materialized", published.code);
  const mapScaffoldInventory = JSON.parse(readFileSync(join(fixture.root, "architecture/map/inventory.json"), "utf8"));
  assert.equal(mapScaffoldInventory.status, "materialized", "scaffold map inventory advances from design-pending to materialized");
  assert.equal(mapScaffoldInventory.coverage, "designed");
  assert.deepEqual(mapScaffoldInventory.modules, ["application"]);
  assert.equal(mapScaffoldInventory.designSource, HF9_PLAN);
  const policy = JSON.parse(readFileSync(join(fixture.root, M3_POLICY), "utf8"));
  assert.equal(policy.schema, "pipeline.architecture-boundary-policy.v1");
  assert.deepEqual(policy.excludedPaths.map((entry) => entry.pattern), ["docs/**", "public/**", "static/**", "assets/**"], "an owned document file (docs/contract.md) does not hide the docs class");
  for (const [file, text] of Object.entries({ "src/application.mjs": "export {};\n", "tests/application.test.mjs": "export {};\n", "public/app.js": "export {};\n", "assets/logo.mjs": "export {};\n" })) hf9Put(fixture.root, file, text);
  const files = readdirSync(fixture.root, { recursive: true }).map((entry) => String(entry).split("\\").join("/")).filter((entry) => /\.(?:mjs|js)$/u.test(entry) && /^(?:src|tests|public|assets)\//u.test(entry));
  const checked = checkArchitectureBoundaries({ rootDir: fixture.root }, { listFiles: () => files });
  assert.equal(checked.status, "pass", JSON.stringify(checked.violations));
  const settled = mod.inspectArchitectureMaterializationTargets(fixture.root, {});
  assert.deepEqual(settled.targets, [], "the step is settled, nothing is published a second time");
  assert.equal(mod.materializeArchitectureDesign(fixture.root, { lock: m3Lock(fixture.root) }).status, "materialized");
  assert.equal(JSON.stringify(JSON.parse(readFileSync(join(fixture.root, M3_POLICY), "utf8"))), JSON.stringify(policy), "a repeated step changes no byte");
});

test("M3-07 an existing policy is never replaced by a materialization, and a refresh over a settled map writes the missing one once", async () => {
  const { stage, mod } = await hf9Load();
  const own = (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: "a".repeat(64), specSha256: hf9Sha(HF9_SPEC_TEXT) });
  const kept = f1Fixture(stage, { edit: own });
  hf9Put(kept.root, M3_POLICY, '{"accepted":"by the project"}\n');
  assert.equal(mod.inspectArchitectureMaterializationTargets(kept.root, {}).targets.some((target) => target.path === M3_POLICY), false, "an existing policy is not a target");
  assert.equal(mod.materializeArchitectureDesign(kept.root, { lock: m3Lock(kept.root) }).status, "materialized");
  assert.equal(readFileSync(join(kept.root, M3_POLICY), "utf8"), '{"accepted":"by the project"}\n', "not one byte of an existing policy changes");
  const missing = f1Fixture(stage, { edit: own });
  assert.equal(mod.materializeArchitectureDesign(missing.root, { lock: m3Lock(missing.root) }).status, "materialized");
  assert.equal(JSON.parse(readFileSync(join(missing.root, M3_POLICY), "utf8")).schema, "pipeline.architecture-boundary-policy.v1");
});

test("M3-08 a design whose modules own every non-module class gets no policy, and a settled materialization is never given one later", async () => {
  const { stage, mod } = await hf9Load();
  const all = hf9Fixture(stage, { block: true, scaffold: "exact", designInput: m3Design(["src/**", "tests/**", "docs/**", "public/**", "static/**", "assets/**"]) });
  assert.equal(mod.inspectArchitectureMaterializationTargets(all.root, {}).targets.some((target) => target.path === M3_POLICY), false);
  assert.equal(mod.materializeArchitectureDesign(all.root, { lock: m3Lock(all.root) }).status, "materialized");
  assert.equal(readdirSync(join(all.root, "architecture")).includes("boundary-policy.json"), false, "no empty or noise policy");
  const settled = f1Fixture(stage, {});
  assert.equal(mod.inspectArchitectureDesign(settled.root, null, {}).status, "materialized");
  assert.deepEqual(mod.inspectArchitectureMaterializationTargets(settled.root, {}).targets, [], "a materialized map is not touched again, so the tree never changes later");
});

test("C45: sanctioned Contract Notes in a concept file and regenerated overview.html stay valid without drift, while frontmatter/arbitrary drift fails closed", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = f1Fixture(stage, { edit: (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: f.prdSha, specSha256: hf9Sha(HF9_SPEC_TEXT) }) });
  const conceptPath = join(fixture.root, "architecture/map/application.md");
  const sealedConcept = readFileSync(conceptPath, "utf8");
  const notes = "\n## Contract Notes\n\n- `src/app.mjs`: Public entry point documented after implementation.\n";

  // Sanctioned notes section below exact sealed prefix is admitted for active design and with regenerated overview.html.
  writeFileSync(conceptPath, `${sealedConcept}${notes}`);
  assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).status, "materialized", "Contract Notes below sealed prefix do not trigger drift");
  writeArchitectureOverview(fixture.root);
  assert.equal(checkArchitectureOverview(fixture.root).ok, true);
  assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).status, "materialized", "regenerated overview.html derived from valid Contract Notes stays valid");

  // Also valid after feature close (inspectClosedFeatureArchitecture).
  const statePath = join(fixture.root, "project/pipeline-state.json");
  const closedState = JSON.parse(readFileSync(statePath, "utf8"));
  delete closedState.planApproval;
  closedState.planApproved = false;
  closedState.closedFeatures = [{ id: HF9_FEATURE, planPath: HF9_PLAN }];
  writeFileSync(statePath, JSON.stringify(closedState, null, 2));
  assert.equal(mod.inspectClosedFeatureArchitecture(fixture.root).status, "closed-feature-design");

  // Restore active state and verify negative controls fail closed.
  const active = f1Fixture(stage, { edit: (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: f.prdSha, specSha256: hf9Sha(HF9_SPEC_TEXT) }) });
  const activeConcept = join(active.root, "architecture/map/application.md");
  const baseBytes = readFileSync(activeConcept, "utf8");
  writeFileSync(activeConcept, `${baseBytes}\n## Contract Notes\n   \n`);
  assert.equal(mod.inspectArchitectureDesign(active.root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "empty Contract Notes section is rejected");
  writeFileSync(activeConcept, `${baseBytes}\narbitrary drift\n`);
  assert.equal(mod.inspectArchitectureDesign(active.root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "non-sanctioned suffix is rejected");
  writeFileSync(activeConcept, `${baseBytes.replace("application", "tampered")}${notes}`);
  assert.equal(mod.inspectArchitectureDesign(active.root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "frontmatter tamper with Contract Notes is rejected");
  writeFileSync(activeConcept, `${baseBytes}${notes}`);
  writeFileSync(join(active.root, "architecture/map/overview.html"), `${readFileSync(join(active.root, "architecture/map/overview.html"), "utf8")}\n<!-- hand edit -->\n`);
  assert.equal(mod.inspectArchitectureDesign(active.root, null, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "hand-edited overview.html is rejected");
});

test("C45: follow-up K-13 additive extension and reopen-design preserve sanctioned Contract Notes and refresh overview.html", async () => {
  const { stage, mod } = await hf9Load();
  const fixture = k13Fixture(stage);
  const enginePath = join(fixture.root, "architecture/map/engine.md");
  const notes = "\n## Contract Notes\n\n- `src/engine.mjs`: Engine contract updated in Feature 2.\n";
  writeFileSync(enginePath, `${readFileSync(enginePath, "utf8")}${notes}`);
  writeArchitectureOverview(fixture.root);

  const inspected = mod.inspectArchitectureDesign(fixture.root, null, {});
  assert.equal(inspected.status, "materialization-required", inspected.code);
  const lockPath = join(fixture.root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-1", ownerNonce: "nonce-1" }));
  const published = mod.materializeArchitectureDesign(fixture.root, { lock: { ok: true, path: lockPath, token: "token-1", ownerNonce: "nonce-1" } });
  assert.equal(published.status, "materialized", published.code);
  assert.ok(readFileSync(enginePath, "utf8").endsWith(notes), "Contract Notes on predecessor module are preserved across K-13 extension");
  assert.equal(checkArchitectureOverview(fixture.root).ok, true, "re-rendered overview.html stays current with preserved Contract Notes");
  assert.equal(mod.inspectArchitectureDesign(fixture.root, null, {}).status, "materialized", "extended design settles cleanly");

  // Same preservation on reopen-design (refreshReceiptAfterReapproval).
  const own = (r, f) => ({ ...r, featureId: HF9_FEATURE, planPath: HF9_PLAN, planSha256: "a".repeat(64), specSha256: hf9Sha(HF9_SPEC_TEXT) });
  const reopened = f1Fixture(stage, { edit: own });
  const appPath = join(reopened.root, "architecture/map/application.md");
  const reopenNotes = "\n## Contract Notes\n\n- `src/app.mjs`: Preserved across reopen-design.\n";
  writeFileSync(appPath, `${readFileSync(appPath, "utf8")}${reopenNotes}`);
  writeArchitectureOverview(reopened.root);
  const reopenLock = join(reopened.root, "project", "pipeline-state.json.lock");
  writeFileSync(reopenLock, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "token-2", ownerNonce: "nonce-2" }));
  const republished = mod.materializeArchitectureDesign(reopened.root, { lock: { ok: true, path: reopenLock, token: "token-2", ownerNonce: "nonce-2" } });
  assert.equal(republished.status, "materialized", republished.code);
  assert.ok(readFileSync(appPath, "utf8").endsWith(reopenNotes), "Contract Notes preserved across reopen-design");
  assert.equal(checkArchitectureOverview(reopened.root).ok, true, "overview.html stays current after reopen-design");
});

test("C60: follow-up mini feature without a design block inherits an intact closed predecessor materialization and fails closed on drift, scope mismatch, or non-mini profile", async () => {
  const { stage, mod } = await hf9Load();
  const { extractPlanningSurfacePaths } = await import("./architecture-entry-readiness.mjs");
  const base = f1Fixture(stage, {});
  const predecessorPrd = readFileSync(join(base.root, HF9_PLAN), "utf8");
  hf9Put(base.root, "specs/old/prd.md", predecessorPrd);
  const receiptPath = join(base.root, "architecture/design-materialization.json");
  const receiptJson = JSON.parse(readFileSync(receiptPath, "utf8"));
  receiptJson.planSha256 = hf9Sha(predecessorPrd);
  writeFileSync(receiptPath, `${JSON.stringify(receiptJson, null, 2)}\n`);

  const miniPlanPath = "specs/mini-ci-fix/prd.md";
  const miniSpecPath = "specs/mini-ci-fix/spec.md";
  const miniPrd = "# Mini CI workflow fix\n\nUpdates `.github/workflows/release.yml` and `src/app.mjs`.\n";
  const miniSpec = "# Spec\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | Workflow passes | `tests/app.test.mjs` |\n";
  mkdirSync(join(base.root, "specs/mini-ci-fix"), { recursive: true });
  writeFileSync(join(base.root, miniPlanPath), miniPrd);
  writeFileSync(join(base.root, miniSpecPath), miniSpec);
  const statePath = join(base.root, "project/pipeline-state.json");
  const st = JSON.parse(readFileSync(statePath, "utf8"));
  st.activeFeature = { id: "mini-ci-fix", planPath: miniPlanPath, phase: "design" };
  st.planSubmission = { featureId: "mini-ci-fix", planPath: miniPlanPath, planSha256: hf9Sha(miniPrd), specPath: miniSpecPath, specSha256: hf9Sha(miniSpec), profile: "mini" };
  st.planApproval = { schema: "pipeline.plan-approval.v7", poGateAuthority: { planPath: miniPlanPath, specPath: miniSpecPath } };
  st.continuity = { featureId: "mini-ci-fix", authority: { prd: { path: miniPlanPath, sha256: hf9Sha(miniPrd) }, spec: { path: miniSpecPath, sha256: hf9Sha(miniSpec) } } };
  writeFileSync(statePath, JSON.stringify(st, null, 2));

  const inherited = mod.inspectArchitectureDesign(base.root, miniPlanPath, {});
  assert.equal(inherited.ok, true, JSON.stringify(inherited));
  assert.equal(inherited.status, "materialized");
  assert.equal(inherited.inheritedFrom?.featureId, "feat-0");
  assert.equal(inherited.planningSurface, null, "inherited mini defers planningSurface derivation to the active mini PRD");
  assert.deepEqual(extractPlanningSurfacePaths(base.root, miniPrd), [".github/workflows/release.yml", "src/app.mjs"]);

  // Negative 1: non-mini feature without design block still requires pipeline-architecture-design.
  writeFileSync(statePath, JSON.stringify({ ...st, planSubmission: { ...st.planSubmission, profile: "feature" } }, null, 2));
  assert.equal(mod.inspectArchitectureDesign(base.root, miniPlanPath, {}).code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");

  // Negative 2: mini feature whose taskScope is outside closed predecessor disposition.scope is refused.
  writeFileSync(statePath, JSON.stringify(st, null, 2));
  assert.equal(mod.inspectArchitectureDesign(base.root, "outside/unowned.mjs", {}).code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");

  // Negative 3: drifted materialized target still fails closed with ARCHITECTURE-DESIGN-ARTIFACT-DRIFT.
  const conceptFile = join(base.root, "architecture/map/application.md");
  const originalConcept = readFileSync(conceptFile, "utf8");
  writeFileSync(conceptFile, `${originalConcept}\nunauthorized drift\n`);
  assert.equal(mod.inspectArchitectureDesign(base.root, miniPlanPath, {}).code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT");
  writeFileSync(conceptFile, originalConcept);

  // Negative 4: tampered closed predecessor PRD fails closed with ARCHITECTURE-DESIGN-RECEIPT-STALE.
  hf9Put(base.root, "specs/old/prd.md", `${predecessorPrd}\ntampered\n`);
  assert.equal(mod.inspectArchitectureDesign(base.root, miniPlanPath, {}).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
  hf9Put(base.root, "specs/old/prd.md", predecessorPrd);

  // Negative 5: unclosed predecessor receipt fails closed with ARCHITECTURE-DESIGN-PACKAGE-REQUIRED.
  writeFileSync(statePath, JSON.stringify({ ...st, closedFeatures: [] }, null, 2));
  assert.equal(mod.inspectArchitectureDesign(base.root, miniPlanPath, {}).code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
});

// C72 C43 (R5 greenfield): a PRD path the inspector refuses named no field and no rule.
test("C72 C43: ARCHITECTURE-DESIGN-PATH-INVALID of the draft inspector names the field and the expected path form", async () => {
  const mod = await import("./architecture-design.mjs");
  const root = mkdtempSync(join(tmpdir(), "arch-path-"));
  try {
    for (const planPath of ["../outside/prd.md", "specs\\x\\prd.md", "/abs/prd.md"]) {
      const refused = mod.inspectArchitectureDesignDraft({ rootDir: root, planPath, expectedPlanSha256: "0".repeat(64) });
      assert.equal(refused.ok, false);
      assert.equal(refused.code, "ARCHITECTURE-DESIGN-PATH-INVALID", planPath);
      assert.equal(refused.field, "planPath", planPath);
      assert.match(refused.expected, /repository-relative/u);
      assert.match(refused.expected, /specs\/[a-z-]+\/prd\.md/u, "an example of the form");
    }
    assert.match(mod.architectureDraftRepairGuidance({ ok: false, code: "ARCHITECTURE-DESIGN-PATH-INVALID", field: "planPath", expected: "x", rejectedValue: "../a" }), /planPath/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C75 L2 R-8 follow-up (AC-264 is the closest existing accepted criterion): since C75 F the commit-pipeline-owned route commits the materialized files from the writer's authenticated record.
test("C75 L2 R-8: the materialization prints the commit-pipeline-owned command, and a clean-tree refusal no longer calls the armed materialized files foreign", async () => {
  const { spawnSync } = await import("node:child_process");
  const { createHash } = await import("node:crypto");
  const { architectureCommitStep } = await import("./architecture-design.mjs");
  const { cleanTreeRemedy, COMMIT_PIPELINE_OWNED_SCRIPT } = await import("./pipeline-owned-files.mjs");
  const { WRITER_COMMIT_SCHEMA, writerCommitMac } = await import("./protected-test-paths.mjs");
  const root = mkdtempSync(join(tmpdir(), "l2-r8-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
    mkdirSync(join(root, "architecture"), { recursive: true });
    const armed = "architecture/design-materialization.json";
    writeFileSync(join(root, armed), "{}\n");
    writeFileSync(join(root, "architecture/other.json"), "{}\n");
    const sha256 = createHash("sha256").update(readFileSync(join(root, armed))).digest("hex");
    // The record the writer arms (HMAC-authenticated, under the git common directory), written as commit-pipeline-owned.test.mjs does.
    const store = join(root, ".git", "agent-pipeline", "writer-commit");
    mkdirSync(store, { recursive: true });
    const keyHex = "ab".repeat(32);
    writeFileSync(join(store, "mac.key"), `${keyHex}\n`);
    const core = { schema: WRITER_COMMIT_SCHEMA, id: "000000000000001-aaaaaaaaaaaa", writer: "pipeline-state.mjs materialize-architecture", rerun: "rerun", armedAt: "2026-12-02T00:00:00.000Z", entries: [{ path: armed, sha256, consumedAtHead: null }] };
    writeFileSync(join(store, `${core.id}.json`), `${JSON.stringify({ ...core, mac: writerCommitMac(keyHex, core) })}\n`);
    const step = architectureCommitStep(root).commitStep;
    assert.ok(step.includes(`node ${COMMIT_PIPELINE_OWNED_SCRIPT} --root ${root} --agent`), step);
    assert.equal(step.includes("git add --"), false, "the hand git route is no longer printed");
    assert.equal(step.includes("git commit -F"), false, step);
    const only = cleanTreeRemedy(`?? ${armed}\n`, root);
    assert.match(only, /only the Pipeline's own state files are uncommitted/u, only);
    assert.ok(only.includes(armed), only);
    const mixed = cleanTreeRemedy(`?? ${armed}\n?? architecture/other.json\n`, root);
    assert.match(mixed, /these uncommitted files are not the Pipeline's own \(architecture\/other\.json\)/u, mixed);
    assert.match(mixed, /afterwards commit the Pipeline's own files \(architecture\/design-materialization\.json\)/u, mixed);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("GF16-2: accepted ADR composition roots materialize into boundary-policy.json and exempt HTML script and relative imports", async () => {
  const { spawnSync } = await import("node:child_process");
  const { checkArchitectureBoundaries } = await import("../scripts/architecture-boundary-check.mjs");
  const { stage, mod } = await hf9Load();
  const base = hf9Design();
  const shellMod = { id: "shell", responsibility: "App composition root", nonResponsibilities: [], ownedPaths: ["src/index.html", "src/shell/**"],
    publicContracts: ["src/index.html"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/shell.test.mjs"], adrReferences: [] };
  const coreMod = { id: "core", responsibility: "Core domain", nonResponsibilities: [], ownedPaths: ["src/core/**"],
    publicContracts: ["src/core/boot.js"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/core.test.mjs"], adrReferences: [] };
  const designInput = { ...base, modules: [shellMod, coreMod], implementationSurface: ["src/index.html", "src/shell/app.mjs", "src/core/boot.js"],
    fitnessModel: { ...base.fitnessModel, modules: [shellMod, coreMod].map(({ id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints }) => ({ id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints })) } };
  const fixture = hf9Fixture(stage, { block: true, scaffold: "exact", designInput });
  const adrMd = "# ADR-0001: Composition root\n\nStatus: Accepted\ncomposition-root: src/index.html\n\n## Composition root\n- `src/shell/**`\n";
  hf9Put(fixture.root, "docs/adr/0001-composition-root.md", adrMd);
  hf9Put(fixture.root, "docs/adr/0001-composition-root.json", JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: "0001-composition-root", title: "Composition root", status: "accepted", digest: hf9Sha(adrMd), scope: "project", date: "2026-12-05" }, null, 2));
  const materialized = mod.materializeArchitectureDesign(fixture.root, { lock: m3Lock(fixture.root) });
  assert.equal(materialized.status, "materialized", materialized.code);
  const policy = JSON.parse(readFileSync(join(fixture.root, M3_POLICY), "utf8"));
  assert.ok(Array.isArray(policy.compositionRoots), "boundary-policy.json must carry compositionRoots");
  assert.ok(policy.compositionRoots.some((r) => r.pattern === "src/index.html"), JSON.stringify(policy.compositionRoots));
  assert.ok(policy.compositionRoots.some((r) => r.pattern === "src/shell/**"), JSON.stringify(policy.compositionRoots));
  hf9Put(fixture.root, "src/index.html", "<!doctype html><script src=\"./core/boot.js\"></script>\n");
  hf9Put(fixture.root, "src/shell/app.mjs", "import { x } from '../core/boot.js';\nexport const y = x;\n");
  hf9Put(fixture.root, "src/core/boot.js", "export const x = 1;\n");
  hf9Put(fixture.root, "tests/shell.test.mjs", "import test from 'node:test'; test('ok', () => {});\n");
  hf9Put(fixture.root, "tests/core.test.mjs", "import test from 'node:test'; test('ok', () => {});\n");
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: fixture.root }).status, 0);
  assert.equal(spawnSync("git", ["add", "-A"], { cwd: fixture.root }).status, 0);
  assert.equal(spawnSync("git", ["commit", "-qm", "init"], { cwd: fixture.root }).status, 0);
  const checked = checkArchitectureBoundaries({ rootDir: fixture.root });
  assert.equal(checked.status, "pass", JSON.stringify(checked.violations));
  assert.deepEqual(checked.violations.filter((v) => v.rule === "forbidden-dependency"), []);
});

test("GF16-2: draft, rejected, and superseded ADRs do not exempt dependencies and non-root forbidden imports still fail", async () => {
  const { spawnSync } = await import("node:child_process");
  const { checkArchitectureBoundaries } = await import("../scripts/architecture-boundary-check.mjs");
  const { stage, mod } = await hf9Load();
  const base = hf9Design();
  const shellMod = { id: "shell", responsibility: "Shell", nonResponsibilities: [], ownedPaths: ["src/shell/**"], publicContracts: ["src/shell/app.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/shell.test.mjs"], adrReferences: [] };
  const otherMod = { id: "other", responsibility: "Other", nonResponsibilities: [], ownedPaths: ["src/other/**"], publicContracts: ["src/other/bad.mjs"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/other.test.mjs"], adrReferences: [] };
  const coreMod = { id: "core", responsibility: "Core", nonResponsibilities: [], ownedPaths: ["src/core/**"], publicContracts: ["src/core/boot.js"], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/core.test.mjs"], adrReferences: [] };
  const designInput = { ...base, modules: [shellMod, otherMod, coreMod], implementationSurface: ["src/shell/app.mjs", "src/other/bad.mjs", "src/core/boot.js"],
    fitnessModel: { ...base.fitnessModel, modules: [shellMod, otherMod, coreMod].map(({ id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints }) => ({ id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints })) } };
  const fixture = hf9Fixture(stage, { block: true, scaffold: "exact", designInput });
  hf9Put(fixture.root, "docs/adr/draft-other.md", "# Draft\n\ncomposition-root: src/other/**\n");
  hf9Put(fixture.root, "docs/adr/0002-rejected.md", "# ADR-0002: No\n\nStatus: Rejected\ncomposition-root: src/other/**\n");
  hf9Put(fixture.root, "docs/adr/0003-superseded.md", "# ADR-0003: Old\n\ncomposition-root: src/other/**\n");
  hf9Put(fixture.root, "docs/adr/0003-superseded.json", JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: "0003-superseded", title: "Old", status: "superseded", digest: hf9Sha("# ADR-0003: Old\n\ncomposition-root: src/other/**\n"), scope: "project", date: "2026-12-05" }, null, 2));
  const acceptedMd = "# ADR-0001: Shell\n\ncomposition-root: src/shell/**\n";
  hf9Put(fixture.root, "docs/adr/0001-shell.md", acceptedMd);
  hf9Put(fixture.root, "docs/adr/0001-shell.json", JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: "0001-shell", title: "Shell", status: "accepted", digest: hf9Sha(acceptedMd), scope: "project", date: "2026-12-05" }, null, 2));
  const prospective = mod.deriveCompositionRootsFromAdrs(fixture.root, {
    prospectiveTargets: [
      { path: "docs/adr/0004-prospective.md", bytes: "# ADR-0004\n\ncomposition-root: src/prospective/**\n" },
      { path: "docs/adr/0004-prospective.json", bytes: JSON.stringify({ status: "accepted" }) },
    ],
  });
  assert.ok(prospective.some((r) => r.pattern === "src/prospective/**"), JSON.stringify(prospective));
  assert.equal(prospective.some((r) => r.pattern === "src/other/**"), false, "draft/rejected/superseded ADRs must be excluded");
  const materialized = mod.materializeArchitectureDesign(fixture.root, { lock: m3Lock(fixture.root) });
  assert.equal(materialized.status, "materialized", materialized.code);
  const policy = JSON.parse(readFileSync(join(fixture.root, M3_POLICY), "utf8"));
  assert.equal((policy.compositionRoots ?? []).some((r) => r.pattern === "src/other/**"), false);
  hf9Put(fixture.root, "src/shell/app.mjs", "export const s = 1;\n");
  hf9Put(fixture.root, "src/other/bad.mjs", "import { x } from '../core/boot.js';\nexport const z = x;\n");
  hf9Put(fixture.root, "src/core/boot.js", "export const x = 1;\n");
  hf9Put(fixture.root, "tests/shell.test.mjs", "import test from 'node:test'; test('ok', () => {});\n");
  hf9Put(fixture.root, "tests/other.test.mjs", "import test from 'node:test'; test('ok', () => {});\n");
  hf9Put(fixture.root, "tests/core.test.mjs", "import test from 'node:test'; test('ok', () => {});\n");
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: fixture.root }).status, 0);
  assert.equal(spawnSync("git", ["add", "-A"], { cwd: fixture.root }).status, 0);
  assert.equal(spawnSync("git", ["commit", "-qm", "init"], { cwd: fixture.root }).status, 0);
  const checked = checkArchitectureBoundaries({ rootDir: fixture.root });
  assert.notEqual(checked.status, "pass");
  assert.ok(checked.violations.some((v) => v.rule === "forbidden-dependency" && v.file === "src/other/bad.mjs"), JSON.stringify(checked.violations));
});

// Consolidated from architecture-design-followup.test.mjs (C97-2 suite-registration hygiene)
const FOLLOWUP_LIB = fileURLToPath(new URL("./", import.meta.url));
const followupSha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const followupPut = (root, rel, text) => {
  const target = join(root, ...rel.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};
const prdWithBlock = (title, body, designInput) =>
  `${title}\n\n${body}\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(designInput, null, 2)}\n\`\`\`\n`;

const FOLLOWUP_STUBS = new Map([
  ["./plan-spec-state-v2.mjs", "stub-lifecycle.mjs"],
  ["./po-gate-authority.mjs", "stub-authority.mjs"],
  ["./design-workflow-package.mjs", "stub-dwp.mjs"],
  ["./design-workflow-approval.mjs", "stub-dwa.mjs"],
  ["./critical-human-proof-policy.mjs", "stub-policy.mjs"],
]);
const FOLLOWUP_STUB_SOURCES = {
  "stub-lifecycle.mjs": 'export function derivePlanLifecycle() { return { ok: true, status: "approved" }; }\n',
  "stub-authority.mjs": 'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport function validatePoGateAuthorityForRepository({ repoRoot }) {\n  const state = JSON.parse(readFileSync(join(repoRoot, "project", "pipeline-state.json"), "utf8"));\n  return { ok: true, value: state.planApproval.poGateAuthority };\n}\n',
  "stub-dwp.mjs": 'export function readDesignWorkflowPackageFromRepository() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\nexport function rereadApprovedDesignWorkflowPackage() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\n',
  "stub-dwa.mjs": 'export function verifyStoredDesignWorkflowPackageSignature() { return { ok: false, code: "TEST-DWA-UNUSED" }; }\n',
  "stub-policy.mjs": 'export function readCriticalHumanProofPolicy() { return { ok: false, code: "TEST-POLICY-UNUSED" }; }\n',
};

let followupStagedMod;
async function loadStagedArchFollowup() {
  followupStagedMod ??= (async () => {
    const stage = mkdtempSync(join(tmpdir(), "arch-followup-staged-"));
    process.on("exit", () => { try { rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ } });
    for (const [file, source] of Object.entries(FOLLOWUP_STUB_SOURCES)) writeFileSync(join(stage, file), source);
    const rewritten = readFileSync(join(FOLLOWUP_LIB, "architecture-design.mjs"), "utf8").replace(/(["'])(\.{1,2}\/[^"']+)\1/gu, (_m, q, spec) => {
      const target = FOLLOWUP_STUBS.has(spec) ? join(stage, FOLLOWUP_STUBS.get(spec)) : resolve(FOLLOWUP_LIB, spec);
      return `${q}${pathToFileURL(target).href}${q}`;
    });
    writeFileSync(join(stage, "architecture-design-staged.mjs"), rewritten);
    return import(pathToFileURL(join(stage, "architecture-design-staged.mjs")).href);
  })();
  return followupStagedMod;
}

function makeFollowupModule(id, over = {}) {
  return {
    id,
    responsibility: `the ${id} module`,
    nonResponsibilities: ["Network"],
    ownedPaths: [`src/${id}.mjs`],
    publicContracts: [`src/${id}.mjs`],
    allowedDependencies: [],
    authorityEffects: [],
    verificationEntryPoints: [`tests/${id}.test.mjs`],
    adrReferences: [],
    ...over,
  };
}

function makeFollowupDesign(modules, over = {}) {
  return {
    schema: "pipeline.architecture-design.v1",
    repositoryKind: "greenfield",
    disposition: {
      decision: "approved-scoped",
      scope: ["src/", "tests/", "architecture/", "specs/"],
      rationale: "Explicit design scope",
    },
    modules,
    implementationSurface: modules.flatMap((m) => m.publicContracts),
    fitnessModel: {
      schema: "pipeline.fitness-model.v1",
      profileId: "local",
      revision: 1,
      allowedBoundaryCrossings: [],
      antiFragmentationPolicy: { rejectTrivialFacades: true },
    },
    ...over,
  };
}

function makeFollowupLock(root, nonce = "nonce-1") {
  const lockPath = join(root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "tok-1", ownerNonce: nonce }));
  return { ok: true, path: lockPath, token: "tok-1", ownerNonce: nonce };
}

function seedClosedMaterializedFixture({
  oldModules = [makeFollowupModule("engine")],
  oldScope = ["src/", "tests/", "architecture/", "specs/old/prd.md"],
  activeId = "feat-2",
  activePlanPath = "specs/feat-2/prd.md",
  activeProfile = "mini",
  activeDesign = null,
  activePrdBody = "Follow-up feature.",
  driftTarget = false,
} = {}) {
  const root = actualAuthorityFixture({ stage: "presented" }).dir;
  for (const target of initialGreenfieldMapTargets("fresh")) {
    try { unlinkSync(join(root, target.path)); } catch { /* absent */ }
  }
  const oldPlanPath = "specs/old/prd.md";
  const oldSpecPath = "specs/old/spec.md";
  const oldDesign = makeFollowupDesign(oldModules, {
    disposition: { decision: "approved-scoped", scope: oldScope, rationale: "Predecessor scope" },
  });
  const oldPrd = prdWithBlock("# Old PRD", "Predecessor feature.", oldDesign);
  followupPut(root, oldPlanPath, oldPrd);
  followupPut(root, oldSpecPath, "# Old Spec\n");
  const parsedOld = parseArchitectureDesign(oldPrd);
  const oldTargets = architectureDesignTargets(parsedOld);
  for (const t of oldTargets) followupPut(root, t.path, driftTarget && t.path.endsWith(".md") ? `${t.bytes}\ndrift\n` : t.bytes);
  const receipt = {
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "feat-0",
    planPath: oldPlanPath,
    planSha256: followupSha(oldPrd),
    specSha256: followupSha("# Old Spec\n"),
    designSha256: followupSha(`${JSON.stringify(parsedOld, null, 2)}\n`),
    targets: oldTargets.map((t) => ({ path: t.path, sha256: followupSha(t.bytes) })),
  };
  followupPut(root, "architecture/design-materialization.json", `${JSON.stringify(receipt, null, 2)}\n`);

  const activeSpecPath = `specs/${activeId}/spec.md`;
  const activePrd = activeDesign === null
    ? `# ${activeId} PRD\n\n${activePrdBody}\n`
    : prdWithBlock(`# ${activeId} PRD`, activePrdBody, activeDesign);
  const activeSpec = "# Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | Works | tests/engine.test.mjs |\n";
  followupPut(root, activePlanPath, activePrd);
  followupPut(root, activeSpecPath, activeSpec);

  const statePath = join(root, "project/pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  delete state.planPresentation;
  state.activeFeature = { id: activeId, planPath: activePlanPath, phase: "design" };
  state.closedFeatures = [{ id: "feat-0", planPath: oldPlanPath, closedAt: "2026-12-01T00:00:00.000Z", forCommit: null }];
  state.planSubmission = {
    featureId: activeId,
    planPath: activePlanPath,
    planSha256: followupSha(activePrd),
    specPath: activeSpecPath,
    specSha256: followupSha(activeSpec),
    profile: activeProfile,
  };
  state.planApproval = { schema: "pipeline.plan-approval.v7", poGateAuthority: { planPath: activePlanPath, specPath: activeSpecPath } };
  state.continuity = {
    featureId: activeId,
    authority: {
      prd: { path: activePlanPath, sha256: followupSha(activePrd) },
      spec: { path: activeSpecPath, sha256: followupSha(activeSpec) },
    },
  };
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return { root, planPath: activePlanPath, prdSha: followupSha(activePrd), specPath: activeSpecPath, receipt, oldDesign };
}

function seedGitSubmitRepo(prefix, { profile = "mini", withAdoption = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `c97-git-${prefix}-`));
  const pair = generateKeyPairSync("ed25519");
  const pubPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const signer = { keyReference: "po-key", pair, pubPem, pubSha: followupSha(pubPem) };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
  followupPut(dir, ".gitignore", "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const scope = createGovernanceScopeController();
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
  scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  const userYaml = "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: chat\n";
  const runtimeYaml = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\n";
  followupPut(dir, "pipeline.user.yaml", userYaml);
  followupPut(dir, ".claude/pipeline.yaml", runtimeYaml);
  followupPut(dir, NEUTRAL_MANIFEST, runtimeYaml);
  const cal = { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test" };
  followupPut(dir, NEUTRAL_CALIBRATION, `${JSON.stringify(cal, null, 2)}\n`);
  followupPut(dir, LEGACY_CALIBRATION, `${JSON.stringify(cal, null, 2)}\n`);
  followupPut(dir, "project/critical-human-proof.json", JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["push"],
    waivedKinds: [],
    trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }],
  }, null, 2));
  followupPut(dir, "docs/state.md", "# State\n\n## Current state\n\n**Last updated:** 2026-12-11\n**Lifecycle phase:** no active feature\n\n## Next action\n\nNone.\n");
  if (!withAdoption) {
    for (const t of initialGreenfieldMapTargets("fresh")) followupPut(dir, t.path, t.bytes);
  }
  const commit = (msg) => {
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", `${msg}\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true`], { cwd: dir });
  };
  commit("chore(test): seed repo");
  const common = join(dir, ".git");
  const receipt = createPoGateProfileReceipt({
    repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: dir }),
    primaryRoot: dir,
    sourceBytes: Buffer.from(userYaml),
    runtimeBytes: Buffer.from(runtimeYaml),
    updatedAt: "2026-12-11T00:00:00.000Z",
  });
  const receiptPath = poGateProfileReceiptPath(common);
  mkdirSync(dirname(receiptPath), { recursive: true, mode: 0o700 });
  writeFileSync(receiptPath, serializePoGateProfileReceipt(receipt), { mode: 0o600 });
  chmodSync(receiptPath, 0o600);
  const capture = (args, extraDeps = {}) => {
    const out = [];
    const log = console.log;
    const err = console.error;
    console.log = (...a) => out.push(a.join(" "));
    console.error = (...a) => out.push(a.join(" "));
    try {
      const code = runPipelineState(args, {
        dir,
        now: () => "2026-12-11T12:00:00.000Z",
        toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
        readToolDeferral: () => null,
        readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
        ...extraDeps,
      });
      return { code, out: out.join("\n") };
    } finally {
      console.log = log;
      console.error = err;
    }
  };
  return { dir, commit, capture, signer, profile };
}

test("C97-1 (1): pre-submit follow-up validation catches incompatible module/field changes and missing feature blocks BEFORE PO signature", () => {
  const dropped = seedClosedMaterializedFixture({
    oldModules: [makeFollowupModule("engine"), makeFollowupModule("api")],
    activeProfile: "feature",
    activeDesign: makeFollowupDesign([makeFollowupModule("api")]),
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: dropped.root, planPath: dropped.planPath, expectedPlanSha256: dropped.prdSha, profile: "feature" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
    assert.equal(draft.field, "modules");
    assert.equal(draft.rejectedValue, "engine");
  } finally { rmSync(dropped.root, { recursive: true, force: true }); }

  const featureGrewOwned = seedClosedMaterializedFixture({
    activeProfile: "feature",
    activeDesign: makeFollowupDesign([makeFollowupModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })]),
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: featureGrewOwned.root, planPath: featureGrewOwned.planPath, expectedPlanSha256: featureGrewOwned.prdSha, profile: "feature" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
    assert.equal(draft.field, "modules[engine].ownedPaths");
  } finally { rmSync(featureGrewOwned.root, { recursive: true, force: true }); }

  const featureMissingBlock = seedClosedMaterializedFixture({ activeProfile: "feature", activeDesign: null });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: featureMissingBlock.root, planPath: featureMissingBlock.planPath, expectedPlanSha256: featureMissingBlock.prdSha, profile: "feature" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
  } finally { rmSync(featureMissingBlock.root, { recursive: true, force: true }); }

  const miniBadAuth = seedClosedMaterializedFixture({
    activeProfile: "mini",
    activeDesign: makeFollowupDesign([makeFollowupModule("engine", { authorityEffects: ["writes-disk"] })]),
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: miniBadAuth.root, planPath: miniBadAuth.planPath, expectedPlanSha256: miniBadAuth.prdSha, profile: "mini" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
    assert.equal(draft.field, "modules[engine].authorityEffects");
  } finally { rmSync(miniBadAuth.root, { recursive: true, force: true }); }

  const drifted = seedClosedMaterializedFixture({
    activeProfile: "mini",
    activeDesign: makeFollowupDesign([makeFollowupModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })]),
    driftTarget: true,
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: drifted.root, planPath: drifted.planPath, expectedPlanSha256: drifted.prdSha, profile: "mini" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-ARTIFACT-DRIFT");
  } finally { rmSync(drifted.root, { recursive: true, force: true }); }
});

test("C97-1 (1b): submit-plan refuses follow-up incompatibility before State write", () => {
  const { dir, commit, capture } = seedGitSubmitRepo("followup-submit", { profile: "mini" });
  try {
    const oldDesign = makeFollowupDesign([makeFollowupModule("engine")]);
    const oldSpec = "# Old Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | Old works | tests/engine.test.mjs |\n";
    const oldPrd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(oldSpec)} -->\n# Old`, "Old feature.", oldDesign);
    followupPut(dir, "specs/feat-1/spec.md", oldSpec);
    followupPut(dir, "specs/feat-1/prd_feat-1.md", oldPrd);
    const parsedOld = parseArchitectureDesign(oldPrd);
    const oldTargets = architectureDesignTargets(parsedOld);
    for (const t of oldTargets) followupPut(dir, t.path, t.bytes);
    followupPut(dir, "architecture/design-materialization.json", `${JSON.stringify({
      schema: "pipeline.architecture-design-materialization.v1",
      featureId: "feat-1",
      planPath: "specs/feat-1/prd_feat-1.md",
      planSha256: followupSha(oldPrd),
      specSha256: followupSha(oldSpec),
      designSha256: followupSha(`${JSON.stringify(parsedOld, null, 2)}\n`),
      targets: oldTargets.map((t) => ({ path: t.path, sha256: followupSha(t.bytes) })),
    }, null, 2)}\n`);
    const newSpec = "# New Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | WHEN X, THE SYSTEM SHALL Y. Journeys: a; b. Asserts: ok. | tests/engine.test.mjs |\n";
    const badNewDesign = makeFollowupDesign([makeFollowupModule("engine", { ownedPaths: ["src/other.mjs"], publicContracts: ["src/other.mjs"] })]);
    const newPrd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(newSpec)} -->\n# New`, "Follow-up dropping ownedPath.", badNewDesign);
    followupPut(dir, "specs/feat-2/spec.md", newSpec);
    followupPut(dir, "specs/feat-2/prd_feat-2.md", newPrd);
    commit("docs(spec): seed closed predecessor and invalid mini follow-up");

    assert.equal(capture(["set-feature", "--id", "feat-2", "--plan-path", "specs/feat-2/prd_feat-2.md"]).code, 0);
    const st = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    st.closedFeatures = [{ id: "feat-1", planPath: "specs/feat-1/prd_feat-1.md", closedAt: "2026-12-10T00:00:00.000Z", forCommit: null }];
    writeFileSync(join(dir, "project/pipeline-state.json"), JSON.stringify(st, null, 2));
    const refused = capture(["submit-plan", "--by", "Coordinator", "--profile", "mini"]);
    assert.equal(refused.code, 2, refused.out);
    assert.match(refused.out, /ARCHITECTURE-DESIGN-RECEIPT-STALE/u);
    assert.match(refused.out, /modules\[engine\]\.ownedPaths/u);
    assert.equal(JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")).planSubmission, undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C97-1 (2 & 3): mini additive ownedPaths growth materializes and settles, while negative mini mutations and feature/epic ownedPaths growth remain refused", async () => {
  const mod = await loadStagedArchFollowup();
  const grewDesign = makeFollowupDesign([makeFollowupModule("engine", { ownedPaths: ["src/engine.mjs", "src/helper.mjs"], publicContracts: ["src/engine.mjs", "src/helper.mjs"] })]);
  const miniFix = seedClosedMaterializedFixture({ activeProfile: "mini", activeDesign: grewDesign });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: miniFix.root, planPath: miniFix.planPath, expectedPlanSha256: miniFix.prdSha, profile: "mini" });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    assert.equal(draft.required, true);
    const inspected = mod.inspectArchitectureDesign(miniFix.root, null, {});
    assert.equal(inspected.status, "materialization-required", inspected.code);
    assert.equal(inspected.extendsClosedFeature?.featureId, "feat-0");
    const published = mod.materializeArchitectureDesign(miniFix.root, { lock: makeFollowupLock(miniFix.root) });
    assert.equal(published.status, "materialized", published.code);
    assert.match(readFileSync(join(miniFix.root, "architecture/map/engine.md"), "utf8"), /src\/helper\.mjs/u);
    assert.equal(mod.inspectArchitectureDesign(miniFix.root, null, {}).status, "materialized");
  } finally { rmSync(miniFix.root, { recursive: true, force: true }); }

  // Negative mini controls: dropping ownedPath, dependency cycle, adding authorityEffects.
  for (const [label, modules] of [
    ["drop ownedPath", [makeFollowupModule("engine", { ownedPaths: ["src/helper.mjs"], publicContracts: ["src/helper.mjs"] })]],
    ["cycle", [makeFollowupModule("engine", { allowedDependencies: ["shell"] }), makeFollowupModule("shell", { allowedDependencies: ["engine"] })]],
    ["add authorityEffects", [makeFollowupModule("engine", { authorityEffects: ["network"] })]],
  ]) {
    const bad = seedClosedMaterializedFixture({ activeProfile: "mini", activeDesign: makeFollowupDesign(modules) });
    try {
      const draft = inspectArchitectureDesignDraft({ rootDir: bad.root, planPath: bad.planPath, expectedPlanSha256: bad.prdSha, profile: "mini" });
      assert.equal(draft.ok, false, label);
      assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", label);
      assert.equal(mod.inspectArchitectureDesign(bad.root, null, {}).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", label);
    } finally { rmSync(bad.root, { recursive: true, force: true }); }
  }

  // K-13 strictness preserved for feature and epic.
  for (const profile of ["feature", "epic"]) {
    const strict = seedClosedMaterializedFixture({ activeProfile: profile, activeDesign: grewDesign });
    try {
      const draft = inspectArchitectureDesignDraft({ rootDir: strict.root, planPath: strict.planPath, expectedPlanSha256: strict.prdSha, profile });
      assert.equal(draft.ok, false, profile);
      assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", profile);
      assert.equal(draft.field, "modules[engine].ownedPaths", profile);
      assert.equal(mod.inspectArchitectureDesign(strict.root, null, {}).code, "ARCHITECTURE-DESIGN-RECEIPT-STALE", profile);
    } finally { rmSync(strict.root, { recursive: true, force: true }); }
  }
});

test("C97-1 (4): mini inheritance covers active planPath when predecessor scoped specs/old/prd.md, while outside/unowned.mjs and unowned PRD paths stay refused", async () => {
  const mod = await loadStagedArchFollowup();
  const okFix = seedClosedMaterializedFixture({
    oldScope: ["src/", "tests/", "architecture/", "specs/old/prd.md"],
    activeProfile: "mini",
    activeDesign: null,
    activePrdBody: "Updates `src/engine.mjs`.",
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: okFix.root, planPath: okFix.planPath, expectedPlanSha256: okFix.prdSha, profile: "mini" });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    const inherited = mod.inspectArchitectureDesign(okFix.root, okFix.planPath, {});
    assert.equal(inherited.ok, true, inherited.code);
    assert.equal(inherited.status, "materialized");
    assert.equal(inherited.inheritedFrom?.featureId, "feat-0");
    const outside = mod.inspectArchitectureDesign(okFix.root, "outside/unowned.mjs", {});
    assert.equal(outside.ok, false);
    assert.equal(outside.code, "ARCHITECTURE-DESIGN-SCOPE-MISMATCH");
  } finally { rmSync(okFix.root, { recursive: true, force: true }); }

  const unownedFix = seedClosedMaterializedFixture({
    oldScope: ["src/", "tests/", "architecture/", "specs/old/prd.md"],
    activeProfile: "mini",
    activeDesign: null,
    activePrdBody: "Creates `lib/unowned.mjs` outside predecessor modules.",
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: unownedFix.root, planPath: unownedFix.planPath, expectedPlanSha256: unownedFix.prdSha, profile: "mini" });
    assert.equal(draft.ok, false);
    assert.match(draft.expected ?? "", /prepare-mini-plan/u);
  } finally { rmSync(unownedFix.root, { recursive: true, force: true }); }
});

test("C97-1 (5): adopted repository validates pre-signature, materializes preserving brownfield baseline.json byte-for-byte, settles cleanly, refuses weakened sizeBudgets, and keeps no-block not-required", async () => {
  const mod = await loadStagedArchFollowup();
  const baseModules = [makeFollowupModule("core", { ownedPaths: ["src/core/**"], publicContracts: ["src/core/index.mjs"], verificationEntryPoints: ["tests/core.test.mjs"] })];
  const brownfieldBaselineText = `${JSON.stringify({
    schema: "pipeline.architecture-baseline.v1",
    baselineRevision: 1,
    acceptedViolations: [{ classId: 2, target: "src/legacy.mjs", ruleId: "legacy" }],
    ratchetMetrics: { totalAcceptedViolations: 1, cycleCount: 0, boundaryCrossingsCount: 0 },
  }, null, 2)}\n`;
  const existingFitness = {
    schema: "pipeline.fitness-model.v1",
    profileId: "adopted-app",
    revision: 1,
    modules: baseModules.map(({ id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints }) => ({
      id, ownedPaths, allowedDependencies, authorityEffects, verificationEntryPoints,
    })),
    allowedBoundaryCrossings: [{ from: "core", to: "legacy" }],
    antiFragmentationPolicy: { rejectTrivialFacades: true },
    sizeBudgets: { maxFileLines: 300, maxModuleLines: 1200 },
  };
  const contractNotes = "\n## Contract Notes\n\n- `src/core/index.mjs`: Existing adopted contract note.\n";

  function seedAdopted({ profile = "feature", designInput = null, hasBlock = true } = {}) {
    const root = actualAuthorityFixture({ stage: "presented" }).dir;
    for (const target of initialGreenfieldMapTargets("fresh")) {
      try { unlinkSync(join(root, target.path)); } catch { /* absent */ }
    }
    followupPut(root, "architecture/adoption-state.json", `${JSON.stringify({ schema: "pipeline.adoption-state.v1", state: "approved-scoped", scope: ["src/", "tests/", "architecture/", "specs/"] }, null, 2)}\n`);
    const baseTargets = architectureDesignTargets(parseArchitectureDesign(prdWithBlock("# Base", "Base", makeFollowupDesign(baseModules, { fitnessModel: existingFitness }))));
    for (const t of baseTargets) {
      if (t.path === "architecture/baseline.json") followupPut(root, t.path, brownfieldBaselineText);
      else if (t.path === "architecture/map/core.md") followupPut(root, t.path, `${t.bytes}${contractNotes}`);
      else followupPut(root, t.path, t.bytes);
    }
    const planPath = "specs/feat-adopted/prd.md";
    const specPath = "specs/feat-adopted/spec.md";
    const prdText = hasBlock ? prdWithBlock("# Adopted Follow-up", "Add UI module.", designInput) : "# Adopted Brownfield PRD\n\nNo design block.\n";
    followupPut(root, planPath, prdText);
    followupPut(root, specPath, "# Spec\n");
    const statePath = join(root, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    delete state.planPresentation;
    state.activeFeature = { id: "feat-adopted", planPath, phase: "design" };
    state.planSubmission = { featureId: "feat-adopted", planPath, planSha256: followupSha(prdText), specPath, specSha256: followupSha("# Spec\n"), profile };
    state.planApproval = { schema: "pipeline.plan-approval.v7", poGateAuthority: { planPath, specPath } };
    state.continuity = { featureId: "feat-adopted", authority: { prd: { path: planPath, sha256: followupSha(prdText) }, spec: { path: specPath, sha256: followupSha("# Spec\n") } } };
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    return { root, planPath, prdSha: followupSha(prdText) };
  }

  const uiModule = makeFollowupModule("ui", { ownedPaths: ["src/ui/**"], publicContracts: ["src/ui/view.mjs"], allowedDependencies: ["core"], verificationEntryPoints: ["tests/ui.test.mjs"] });
  const validAdditive = makeFollowupDesign([...baseModules, uiModule], {
    fitnessModel: { ...existingFitness, modules: undefined },
  });
  delete validAdditive.fitnessModel.modules;

  const ok = seedAdopted({ profile: "feature", designInput: validAdditive });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: ok.root, planPath: ok.planPath, expectedPlanSha256: ok.prdSha, profile: "feature" });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    assert.equal(draft.required, true);
    const preMat = mod.inspectArchitectureDesign(ok.root, ok.planPath, {});
    assert.equal(preMat.status, "materialization-required", preMat.code);
    assert.equal(preMat.targets.some((t) => t.path === "architecture/baseline.json"), false);
    const published = mod.materializeArchitectureDesign(ok.root, { lock: makeFollowupLock(ok.root) });
    assert.equal(published.status, "materialized", published.code);
    assert.equal(readFileSync(join(ok.root, "architecture/baseline.json"), "utf8"), brownfieldBaselineText, "baseline.json stays byte-identical");
    assert.ok(readFileSync(join(ok.root, "architecture/map/core.md"), "utf8").endsWith(contractNotes), "Contract Notes preserved");
    assert.equal(JSON.parse(readFileSync(join(ok.root, "architecture/design-materialization.json"), "utf8")).adoptedBaselinePreserved, true);
    assert.equal(mod.inspectArchitectureDesign(ok.root, ok.planPath, {}).status, "materialized", "settled readback has zero drift");
  } finally { rmSync(ok.root, { recursive: true, force: true }); }

  const weakenedBudget = structuredClone(validAdditive);
  weakenedBudget.fitnessModel.sizeBudgets = { maxFileLines: 500, maxModuleLines: 1200 };
  const weak = seedAdopted({ profile: "feature", designInput: weakenedBudget });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: weak.root, planPath: weak.planPath, expectedPlanSha256: weak.prdSha, profile: "feature" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-FITNESS-MISMATCH");
  } finally { rmSync(weak.root, { recursive: true, force: true }); }

  const noBlock = seedAdopted({ profile: "feature", hasBlock: false });
  try {
    assert.deepEqual(inspectArchitectureDesignDraft({ rootDir: noBlock.root, planPath: noBlock.planPath, expectedPlanSha256: noBlock.prdSha, profile: "feature" }), { ok: true, required: false });
    assert.deepEqual(mod.inspectArchitectureDesign(noBlock.root, noBlock.planPath, {}), { ok: true, status: "not-required", required: false, scope: null });
  } finally { rmSync(noBlock.root, { recursive: true, force: true }); }
});

test("C97-1: direct followup helper module exports required diagnostics", async () => {
  const followup = await import("./architecture-design-followup.mjs");
  assert.equal(typeof followup.diagnoseAdditiveExtensionFailure, "function");
  assert.equal(typeof followup.miniInheritanceScopeCovers, "function");
  assert.equal(typeof followup.inspectAdoptedAdditiveDesign, "function");
  assert.equal(typeof followup.inspectFollowupArchitectureDesignDraft, "function");
  assert.equal(followup.diagnoseAdditiveExtensionFailure([makeFollowupModule("engine")], [makeFollowupModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })], { allowOwnedPathsGrowth: true }), null);
  assert.equal(followup.diagnoseAdditiveExtensionFailure([makeFollowupModule("engine")], [makeFollowupModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })], { allowOwnedPathsGrowth: false })?.field, "modules[engine].ownedPaths");
});

function seedSupersededAdoptionRepo({ approvalMode = "signature" } = {}) {
  const { dir, commit, signer } = seedGitSubmitRepo("c97-3-supersede", { profile: "feature" });
  const userYaml = `schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: ${approvalMode}\n`;
  followupPut(dir, "pipeline.user.yaml", userYaml);
  const common = join(dir, ".git");
  const profileReceipt = createPoGateProfileReceipt({
    repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: dir }),
    primaryRoot: dir,
    sourceBytes: Buffer.from(userYaml),
    runtimeBytes: readFileSync(join(dir, ".claude/pipeline.yaml")),
    updatedAt: "2026-12-11T00:00:00.000Z",
  });
  const receiptPath = poGateProfileReceiptPath(common);
  writeFileSync(receiptPath, serializePoGateProfileReceipt(profileReceipt), { mode: 0o600 });

  const modApp = makeFollowupModule("app", { ownedPaths: ["src/app.mjs", "tests/app.test.mjs"], publicContracts: ["src/app.mjs"], verificationEntryPoints: ["tests/app.test.mjs"] });
  const f1Design = makeFollowupDesign([modApp]);
  const f1Spec = "# Feat 1 Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | App works | tests/app.test.mjs |\n";
  const f1Prd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(f1Spec)} -->\n# Feat 1`, "Greenfield feat 1.", f1Design);
  followupPut(dir, "specs/feat-1/spec.md", f1Spec);
  followupPut(dir, "specs/feat-1/prd_feat-1.md", f1Prd);
  followupPut(dir, "src/app.mjs", "export const app = 1;\n");
  followupPut(dir, "tests/app.test.mjs", 'import test from "node:test"; test("app", () => {});\n');
  followupPut(dir, "AGENTS.md", "# Project\n\nSee [Architecture Map](architecture/map/index.md).\n");
  const parsedF1 = parseArchitectureDesign(f1Prd);
  const f1Targets = architectureDesignTargets(parsedF1);
  for (const t of f1Targets) followupPut(dir, t.path, t.bytes);
  const f1Receipt = {
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "feat-1",
    planPath: "specs/feat-1/prd_feat-1.md",
    planSha256: followupSha(f1Prd),
    specSha256: followupSha(f1Spec),
    designSha256: followupSha(`${JSON.stringify(parsedF1, null, 2)}\n`),
    targets: f1Targets.map((t) => ({ path: t.path, sha256: followupSha(t.bytes) })),
  };
  followupPut(dir, "architecture/design-materialization.json", `${JSON.stringify(f1Receipt, null, 2)}\n`);
  commit("feat(arch): feature 1 greenfield receipt");

  const signProof = (request) => ({
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: request.intent.sha256,
    keyReference: signer.keyReference,
    publicKey: signer.pubPem,
    signatureBase64: sign(null, Buffer.from(request.intent.sha256), signer.pair.privateKey).toString("base64"),
  });

  const setApprovedFeatureState = ({ featureId, planPath, specPath, prdText, specText, closedFeatures, discardedFeatures = [], profile = "feature" }) => {
    const activeFeature = { id: featureId, planPath, phase: "design" };
    followupPut(dir, "project/pipeline-state.json", `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature,
      closedFeatures,
      discardedFeatures,
    }, null, 2)}\n`);
    const auth = validatePoGateAuthorityForRepository({
      repoRoot: dir,
      expectedPlanSha256: followupSha(prdText),
      expectedSpecSha256: followupSha(specText),
    });
    assert.equal(auth.ok, true, JSON.stringify(auth));
    const profileSha256 = followupSha(readFileSync(join(dir, "project/pipeline.json"), "utf8"));
    const planSha256 = followupSha(prdText);
    const specSha256 = followupSha(specText);
    const planSubmission = {
      schema: "pipeline.plan-submission.v1",
      featureId,
      planPath,
      planSha256,
      specPath,
      specSha256,
      profile,
      profileSha256,
      submittedBy: "Author",
      submittedAt: "2026-12-11T12:00:00.000Z",
    };
    const state = {
      schema: "pipeline.state.v0",
      activeFeature,
      closedFeatures,
      discardedFeatures,
      planSubmission,
      planApproved: true,
      planApproval: {
        schema: "pipeline.plan-approval.v4",
        approvedBy: "PO",
        approvedAt: "2026-12-11T12:00:00.000Z",
        submissionSha256: sha256CanonicalJson(planSubmission),
        profileSha256,
        poGateAuthority: auth.value,
        priorInvalidationSha256: null,
      },
      continuity: {
        featureId,
        authority: {
          prd: { path: planPath, sha256: planSha256 },
          spec: { path: specPath, sha256: specSha256 },
        },
      },
    };
    followupPut(dir, "project/pipeline-state.json", `${JSON.stringify(state, null, 2)}\n`);
    return state;
  };

  return { dir, commit, signer, modApp, f1Receipt, signProof, setApprovedFeatureState };
}

test("C97-3 (1 & 2): newer PO-signed adoption-state.json supersedes closed greenfield receipt, clears deadlock, and allows additive Feature 3 upgrade", async () => {
  const { isDesignReceiptSupersededByAdoption } = await import("./architecture-design-followup.mjs");
  const { dir, commit, modApp, f1Receipt, signProof, setApprovedFeatureState } = seedSupersededAdoptionRepo();
  try {
    // Feature 2 adds module `core` to architecture/map + fitness-model and commits before PO signs adoption-state.json.
    const modCore = makeFollowupModule("core", { ownedPaths: ["src/core.mjs", "tests/core.test.mjs"], publicContracts: ["src/core.mjs"], verificationEntryPoints: ["tests/core.test.mjs"] });
    const f2MapDesign = makeFollowupDesign([modApp, modCore]);
    const f2Targets = architectureDesignTargets(parseArchitectureDesign(prdWithBlock("# Map", "Adopted map.", f2MapDesign)));
    for (const t of f2Targets) followupPut(dir, t.path, t.bytes);
    followupPut(dir, "src/core.mjs", "export const core = 2;\n");
    followupPut(dir, "tests/core.test.mjs", 'import test from "node:test"; test("core", () => {});\n');
    const baselineBytes = readFileSync(join(dir, "architecture/baseline.json"), "utf8");
    commit("feat(arch): feature 2 expands map to 2 modules");

    const scope = ["src/", "tests/", "architecture/", "specs/", "pipeline.user.yaml", "project/pipeline.json"];
    const adoptionOpts = {
      rootDir: dir,
      decision: "approved-scoped",
      scope,
      rationale: "Feature 2 adopts expanded 2-module map",
      decidedAt: "2026-12-11T12:00:00.000Z",
      decisionRef: "C97-3-ADOPT",
    };
    const request = prepareAdoptionAuthority(adoptionOpts);
    applyAdoptionDecision({ ...adoptionOpts, by: "PO", approvalRequest: request, proof: signProof(request) });
    commit("chore(arch): record PO-signed adoption-state.json");

    // Feature 2 PRD has NO pipeline-architecture-design block.
    const f2Spec = "# Feat 2 Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | Core works | tests/core.test.mjs |\n";
    const f2Prd = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(f2Spec)} -->\n# Feat 2\n\nUpdates \`src/core.mjs\` and \`tests/core.test.mjs\`.\n`;
    followupPut(dir, "specs/feat-2/spec.md", f2Spec);
    followupPut(dir, "specs/feat-2/prd_feat-2.md", f2Prd);
    const closedList = [{ id: "feat-1", planPath: "specs/feat-1/prd_feat-1.md", closedAt: "2026-12-11T01:00:00.000Z", forCommit: null }];
    const f2State = setApprovedFeatureState({
      featureId: "feat-2",
      planPath: "specs/feat-2/prd_feat-2.md",
      specPath: "specs/feat-2/spec.md",
      prdText: f2Prd,
      specText: f2Spec,
      closedFeatures: closedList,
    });

    assert.equal(isDesignReceiptSupersededByAdoption(dir, f2State, f1Receipt), true);
    assert.deepEqual(
      inspectArchitectureDesignDraft({ rootDir: dir, planPath: "specs/feat-2/prd_feat-2.md", expectedPlanSha256: followupSha(f2Prd), profile: "feature" }),
      { ok: true, required: false },
    );
    assert.deepEqual(
      inspectArchitectureDesign(dir, null, {}),
      { ok: true, status: "not-required", required: false, scope: null },
    );
    const disp = checkPlanningAdoptionDisposition(dir);
    assert.equal(disp.ok, true, JSON.stringify(disp));
    assert.equal(disp.disposition, "approved-scoped");
    const readiness = inspectArchitectureEntryReadiness({
      rootDir: dir,
      deps: { inspectCheckpointDebt: () => ({ ok: true, debt: [], resolvedDebt: [] }) },
    });
    assert.equal(readiness.status, "ready", JSON.stringify(readiness));

    // Mini derivation falls through Case B to Case C (adopted modules).
    const miniInherited = deriveMiniArchitectureDesign({
      rootDir: dir,
      featureId: "feat-2",
      planPath: "specs/feat-2/prd_feat-2.md",
      paths: ["src/core.mjs"],
      tests: ["tests/core.test.mjs"],
      state: f2State,
    });
    assert.deepEqual(miniInherited, { ok: true, action: "adopted-inherited", design: null });

    // Feature 3: additive pipeline-architecture-design block adding module `ui`.
    const modUi = makeFollowupModule("ui", { ownedPaths: ["src/ui.mjs", "tests/ui.test.mjs"], publicContracts: ["src/ui.mjs"], allowedDependencies: ["core"], verificationEntryPoints: ["tests/ui.test.mjs"] });
    const miniExtended = deriveMiniArchitectureDesign({
      rootDir: dir,
      featureId: "feat-3",
      planPath: "specs/feat-3/prd_feat-3.md",
      paths: ["src/ui.mjs"],
      tests: ["tests/ui.test.mjs"],
      architecture: { mode: "extend", addModules: [modUi] },
      state: f2State,
    });
    assert.equal(miniExtended.ok, true, JSON.stringify(miniExtended));
    assert.equal(miniExtended.action, "extended-adopted");
    assert.equal(miniExtended.design.modules.map((m) => m.id).join(","), "app,core,ui");

    const f3Design = makeFollowupDesign([modApp, modCore, modUi]);
    const f3Spec = "# Feat 3 Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | UI works | tests/ui.test.mjs |\n";
    const f3Prd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(f3Spec)} -->\n# Feat 3`, "Add UI module.", f3Design);
    followupPut(dir, "specs/feat-3/spec.md", f3Spec);
    followupPut(dir, "specs/feat-3/prd_feat-3.md", f3Prd);
    followupPut(dir, "src/ui.mjs", "export const ui = 3;\n");
    followupPut(dir, "tests/ui.test.mjs", 'import test from "node:test"; test("ui", () => {});\n');
    const f3Closed = [...closedList, { id: "feat-2", planPath: "specs/feat-2/prd_feat-2.md", closedAt: "2026-12-11T13:00:00.000Z", forCommit: null }];
    setApprovedFeatureState({
      featureId: "feat-3",
      planPath: "specs/feat-3/prd_feat-3.md",
      specPath: "specs/feat-3/spec.md",
      prdText: f3Prd,
      specText: f3Spec,
      closedFeatures: f3Closed,
    });

    const f3Draft = inspectArchitectureDesignDraft({ rootDir: dir, planPath: "specs/feat-3/prd_feat-3.md", expectedPlanSha256: followupSha(f3Prd), profile: "feature" });
    assert.equal(f3Draft.ok, true, JSON.stringify(f3Draft));
    assert.equal(f3Draft.required, true);
    const f3Inspected = inspectArchitectureDesign(dir, null, {});
    assert.equal(f3Inspected.ok, true, f3Inspected.code);
    assert.equal(f3Inspected.status, "materialization-required");
    assert.equal(f3Inspected.receiptPreimageSha256, followupSha(JSON.stringify(f1Receipt, null, 2) + "\n"));
    const materialized = materializeArchitectureDesign(dir, { lock: makeFollowupLock(dir) });
    assert.equal(materialized.status, "materialized", materialized.code);
    assert.equal(readFileSync(join(dir, "architecture/baseline.json"), "utf8"), baselineBytes, "baseline.json preserved byte-for-byte");

    const f3Receipt = JSON.parse(readFileSync(join(dir, "architecture/design-materialization.json"), "utf8"));
    assert.equal(f3Receipt.featureId, "feat-3");
    assert.equal(f3Receipt.adoptedBaselinePreserved, true);
    commit("feat(arch): materialize feature 3 receipt");

    // Once Feature 3 closes, isDesignReceiptSupersededByAdoption flips back to false so Feature 3's receipt is authoritative.
    const postF3State = {
      activeFeature: null,
      closedFeatures: [...f3Closed, { id: "feat-3", planPath: "specs/feat-3/prd_feat-3.md", closedAt: "2026-12-11T14:00:00.000Z", forCommit: null }],
      discardedFeatures: [],
    };
    assert.equal(isDesignReceiptSupersededByAdoption(dir, postF3State, f3Receipt), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C97-3 (negative controls): Year-1 adoption before Year-2 receipt, tampered adoption, active-feature receipt, expired/deferred adoption, and corrupt receipt stay fail-closed", async () => {
  const { isDesignReceiptSupersededByAdoption } = await import("./architecture-design-followup.mjs");
  const { dir, commit, modApp, f1Receipt, signProof, setApprovedFeatureState } = seedSupersededAdoptionRepo();
  try {
    const scope = ["src/", "tests/", "architecture/", "specs/", "pipeline.user.yaml", "project/pipeline.json"];
    const baseOpts = {
      rootDir: dir,
      decision: "approved-scoped",
      scope,
      rationale: "Adoption",
      decidedAt: "2026-12-11T12:00:00.000Z",
      expiresAt: "2026-12-31",
      decisionRef: "C97-3-NEG",
    };
    const req = prepareAdoptionAuthority(baseOpts);
    applyAdoptionDecision({ ...baseOpts, by: "PO", approvalRequest: req, proof: signProof(req) });
    commit("chore(arch): record adoption");

    const closedList = [{ id: "feat-1", planPath: "specs/feat-1/prd_feat-1.md", closedAt: "2026-12-11T01:00:00.000Z", forCommit: null }];
    const activeSame = { activeFeature: { id: "feat-1" }, closedFeatures: closedList, discardedFeatures: [] };
    // (iii) Active-feature receipt and unknown-feature receipt MUST NOT supersede; discarded predecessor DOES qualify.
    assert.equal(isDesignReceiptSupersededByAdoption(dir, activeSame, f1Receipt), false);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, { activeFeature: { id: "feat-2" }, closedFeatures: [], discardedFeatures: [] }, f1Receipt), false);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, { activeFeature: { id: "feat-2" }, closedFeatures: [], discardedFeatures: closedList }, f1Receipt, { now: new Date("2026-12-20T00:00:00.000Z") }), true);
    // Corrupt {} receipt and altered receipt digest vs adoptCommit MUST NOT supersede.
    assert.equal(isDesignReceiptSupersededByAdoption(dir, { activeFeature: { id: "feat-2" }, closedFeatures: closedList }, {}), false);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, { activeFeature: { id: "feat-2" }, closedFeatures: closedList }, { ...f1Receipt, designSha256: "0".repeat(64) }, { now: new Date("2026-12-20T00:00:00.000Z") }), false);
    // (iv) Expired adoption MUST NOT supersede.
    const validState = { activeFeature: { id: "feat-2" }, closedFeatures: closedList, discardedFeatures: [] };
    assert.equal(isDesignReceiptSupersededByAdoption(dir, validState, f1Receipt, { now: new Date("2026-12-20T00:00:00.000Z") }), true);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, validState, f1Receipt, { now: new Date("2027-01-01T00:00:00.000Z") }), false);

    // (ii) Tampered adoption-state.json MUST NOT supersede (and draft/inspect fail closed).
    const adoptionFile = join(dir, "architecture/adoption-state.json");
    const savedAdoption = readFileSync(adoptionFile, "utf8");
    const tampered = JSON.parse(savedAdoption);
    tampered.rationale = "Forged rationale";
    writeFileSync(adoptionFile, `${JSON.stringify(tampered, null, 2)}\n`);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, validState, f1Receipt, { now: new Date("2026-12-20T00:00:00.000Z") }), false);
    const f2Spec = "# Feat 2 Spec\n";
    const f2Prd = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(f2Spec)} -->\n# Feat 2\n\nNo design block.\n`;
    followupPut(dir, "specs/feat-2/spec.md", f2Spec);
    followupPut(dir, "specs/feat-2/prd_feat-2.md", f2Prd);
    setApprovedFeatureState({
      featureId: "feat-2",
      planPath: "specs/feat-2/prd_feat-2.md",
      specPath: "specs/feat-2/spec.md",
      prdText: f2Prd,
      specText: f2Spec,
      closedFeatures: closedList,
    });
    assert.equal(inspectArchitectureDesignDraft({ rootDir: dir, planPath: "specs/feat-2/prd_feat-2.md", expectedPlanSha256: followupSha(f2Prd), profile: "feature" }).code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");
    assert.equal(inspectArchitectureDesign(dir, null, {}).code, "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED");

    // Tampered signature MUST NOT supersede.
    const badSig = JSON.parse(savedAdoption);
    badSig.authority.proof.signatureBase64 = Buffer.from("forged").toString("base64");
    writeFileSync(adoptionFile, `${JSON.stringify(badSig, null, 2)}\n`);
    assert.equal(isDesignReceiptSupersededByAdoption(dir, validState, f1Receipt, { now: new Date("2026-12-20T00:00:00.000Z") }), false);
    writeFileSync(adoptionFile, savedAdoption);

    // (iv) Deferred adoption MUST NOT supersede.
    const defOpts = { ...baseOpts, decision: "deferred", rationale: "Deferred only", expiresAt: "2027-06-01" };
    const defReq = prepareAdoptionAuthority(defOpts);
    applyAdoptionDecision({ ...defOpts, by: "PO", approvalRequest: defReq, proof: signProof(defReq) });
    commit("chore(arch): record deferred adoption");
    assert.equal(isDesignReceiptSupersededByAdoption(dir, validState, f1Receipt, { now: new Date("2026-12-20T00:00:00.000Z") }), false);

    // (i) Year-1 brownfield adoption committed BEFORE a newer Year-2 design-materialization.json MUST NOT supersede.
    const y1 = seedGitSubmitRepo("c97-3-year1", { profile: "feature", withAdoption: true });
    try {
      const y1User = "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: signature\n";
      followupPut(y1.dir, "pipeline.user.yaml", y1User);
      const y1Map = makeFollowupDesign([modApp]);
      for (const t of architectureDesignTargets(parseArchitectureDesign(prdWithBlock("# Y1", "Year 1", y1Map)))) {
        followupPut(y1.dir, t.path, t.bytes);
      }
      y1.commit("feat(arch): year-1 map without design receipt");
      const y1Opts = {
        rootDir: y1.dir,
        decision: "approved-scoped",
        scope,
        rationale: "Year-1 adoption",
        decidedAt: "2026-01-01T00:00:00.000Z",
        decisionRef: "Y1-ADOPT",
      };
      const y1Req = prepareAdoptionAuthority(y1Opts);
      const y1Proof = {
        schema: "pipeline.po-approval-proof.v1",
        intentSha256: y1Req.intent.sha256,
        keyReference: y1.signer.keyReference,
        publicKey: y1.signer.pubPem,
        signatureBase64: sign(null, Buffer.from(y1Req.intent.sha256), y1.signer.pair.privateKey).toString("base64"),
      };
      applyAdoptionDecision({ ...y1Opts, by: "PO", approvalRequest: y1Req, proof: y1Proof });
      y1.commit("chore(arch): year-1 PO adoption before any design receipt");

      const y2Spec = "# Y2 Spec\n";
      const y2Prd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${followupSha(y2Spec)} -->\n# Y2`, "Year 2 feature.", y1Map);
      followupPut(y1.dir, "specs/year-2/spec.md", y2Spec);
      followupPut(y1.dir, "specs/year-2/prd_year-2.md", y2Prd);
      const y2Parsed = parseArchitectureDesign(y2Prd);
      const y2Targets = architectureDesignTargets(y2Parsed);
      const y2Receipt = {
        schema: "pipeline.architecture-design-materialization.v1",
        featureId: "year-2",
        planPath: "specs/year-2/prd_year-2.md",
        planSha256: followupSha(y2Prd),
        specSha256: followupSha(y2Spec),
        designSha256: followupSha(`${JSON.stringify(y2Parsed, null, 2)}\n`),
        targets: y2Targets.map((t) => ({ path: t.path, sha256: followupSha(t.bytes) })),
      };
      followupPut(y1.dir, "architecture/design-materialization.json", `${JSON.stringify(y2Receipt, null, 2)}\n`);
      y1.commit("feat(arch): year-2 design receipt");

      const y3State = {
        activeFeature: { id: "year-3" },
        closedFeatures: [{ id: "year-2", planPath: "specs/year-2/prd_year-2.md", closedAt: "2026-12-01T00:00:00.000Z", forCommit: null }],
        discardedFeatures: [],
      };
      assert.equal(isDesignReceiptSupersededByAdoption(y1.dir, y3State, y2Receipt), false);
    } finally { rmSync(y1.dir, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
