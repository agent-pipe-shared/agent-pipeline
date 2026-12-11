// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { architectureDesignTargets, inspectArchitectureDesignDraft, parseArchitectureDesign } from "./architecture-design.mjs";
import { initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { makeAggregateFixture as actualAuthorityFixture } from "./architecture-prospective-materialization.fixture.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER, createPoGateProfileReceipt, derivePoGateRepositoryFingerprint, poGateProfileReceiptPath, serializePoGateProfileReceipt } from "./po-gate-authority.mjs";
import { LEGACY_CALIBRATION, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { run as runPipelineState } from "../scripts/pipeline-state.mjs";

const LIB = fileURLToPath(new URL("./", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const put = (root, rel, text) => {
  const target = join(root, ...rel.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};
const prdWithBlock = (title, body, designInput) =>
  `${title}\n\n${body}\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(designInput, null, 2)}\n\`\`\`\n`;

const STUBS = new Map([
  ["./plan-spec-state-v2.mjs", "stub-lifecycle.mjs"],
  ["./po-gate-authority.mjs", "stub-authority.mjs"],
  ["./design-workflow-package.mjs", "stub-dwp.mjs"],
  ["./design-workflow-approval.mjs", "stub-dwa.mjs"],
  ["./critical-human-proof-policy.mjs", "stub-policy.mjs"],
]);
const STUB_SOURCES = {
  "stub-lifecycle.mjs": 'export function derivePlanLifecycle() { return { ok: true, status: "approved" }; }\n',
  "stub-authority.mjs": 'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport function validatePoGateAuthorityForRepository({ repoRoot }) {\n  const state = JSON.parse(readFileSync(join(repoRoot, "project", "pipeline-state.json"), "utf8"));\n  return { ok: true, value: state.planApproval.poGateAuthority };\n}\n',
  "stub-dwp.mjs": 'export function readDesignWorkflowPackageFromRepository() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\nexport function rereadApprovedDesignWorkflowPackage() { return { ok: false, code: "TEST-DWP-UNUSED" }; }\n',
  "stub-dwa.mjs": 'export function verifyStoredDesignWorkflowPackageSignature() { return { ok: false, code: "TEST-DWA-UNUSED" }; }\n',
  "stub-policy.mjs": 'export function readCriticalHumanProofPolicy() { return { ok: false, code: "TEST-POLICY-UNUSED" }; }\n',
};

let stagedMod;
async function loadStagedArch() {
  stagedMod ??= (async () => {
    const stage = mkdtempSync(join(tmpdir(), "arch-followup-staged-"));
    process.on("exit", () => { try { rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ } });
    for (const [file, source] of Object.entries(STUB_SOURCES)) writeFileSync(join(stage, file), source);
    const rewritten = readFileSync(join(LIB, "architecture-design.mjs"), "utf8").replace(/(["'])(\.{1,2}\/[^"']+)\1/gu, (_m, q, spec) => {
      const target = STUBS.has(spec) ? join(stage, STUBS.get(spec)) : resolve(LIB, spec);
      return `${q}${pathToFileURL(target).href}${q}`;
    });
    writeFileSync(join(stage, "architecture-design-staged.mjs"), rewritten);
    return import(pathToFileURL(join(stage, "architecture-design-staged.mjs")).href);
  })();
  return stagedMod;
}

function makeModule(id, over = {}) {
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

function makeDesign(modules, over = {}) {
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

function makeLock(root, nonce = "nonce-1") {
  const lockPath = join(root, "project", "pipeline-state.json.lock");
  writeFileSync(lockPath, JSON.stringify({ schema: "pipeline.continuity-lock.v0", token: "tok-1", ownerNonce: nonce }));
  return { ok: true, path: lockPath, token: "tok-1", ownerNonce: nonce };
}

function seedClosedMaterializedFixture({
  oldModules = [makeModule("engine")],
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
  const oldDesign = makeDesign(oldModules, {
    disposition: { decision: "approved-scoped", scope: oldScope, rationale: "Predecessor scope" },
  });
  const oldPrd = prdWithBlock("# Old PRD", "Predecessor feature.", oldDesign);
  put(root, oldPlanPath, oldPrd);
  put(root, oldSpecPath, "# Old Spec\n");
  const parsedOld = parseArchitectureDesign(oldPrd);
  const oldTargets = architectureDesignTargets(parsedOld);
  for (const t of oldTargets) put(root, t.path, driftTarget && t.path.endsWith(".md") ? `${t.bytes}\ndrift\n` : t.bytes);
  const receipt = {
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "feat-0",
    planPath: oldPlanPath,
    planSha256: sha(oldPrd),
    specSha256: sha("# Old Spec\n"),
    designSha256: sha(`${JSON.stringify(parsedOld, null, 2)}\n`),
    targets: oldTargets.map((t) => ({ path: t.path, sha256: sha(t.bytes) })),
  };
  put(root, "architecture/design-materialization.json", `${JSON.stringify(receipt, null, 2)}\n`);

  const activeSpecPath = `specs/${activeId}/spec.md`;
  const activePrd = activeDesign === null
    ? `# ${activeId} PRD\n\n${activePrdBody}\n`
    : prdWithBlock(`# ${activeId} PRD`, activePrdBody, activeDesign);
  const activeSpec = "# Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | Works | tests/engine.test.mjs |\n";
  put(root, activePlanPath, activePrd);
  put(root, activeSpecPath, activeSpec);

  const statePath = join(root, "project/pipeline-state.json");
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  delete state.planPresentation;
  state.activeFeature = { id: activeId, planPath: activePlanPath, phase: "design" };
  state.closedFeatures = [{ id: "feat-0", planPath: oldPlanPath, closedAt: "2026-12-01T00:00:00.000Z", forCommit: null }];
  state.planSubmission = {
    featureId: activeId,
    planPath: activePlanPath,
    planSha256: sha(activePrd),
    specPath: activeSpecPath,
    specSha256: sha(activeSpec),
    profile: activeProfile,
  };
  state.planApproval = { schema: "pipeline.plan-approval.v7", poGateAuthority: { planPath: activePlanPath, specPath: activeSpecPath } };
  state.continuity = {
    featureId: activeId,
    authority: {
      prd: { path: activePlanPath, sha256: sha(activePrd) },
      spec: { path: activeSpecPath, sha256: sha(activeSpec) },
    },
  };
  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return { root, planPath: activePlanPath, prdSha: sha(activePrd), specPath: activeSpecPath, receipt, oldDesign };
}

function seedGitSubmitRepo(prefix, { profile = "mini", withAdoption = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `c97-git-${prefix}-`));
  const pair = generateKeyPairSync("ed25519");
  const pubPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const signer = { keyReference: "po-key", pair, pubPem, pubSha: sha(pubPem) };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
  put(dir, ".gitignore", "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const scope = createGovernanceScopeController();
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
  scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  const userYaml = "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: chat\n";
  const runtimeYaml = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\n";
  put(dir, "pipeline.user.yaml", userYaml);
  put(dir, ".claude/pipeline.yaml", runtimeYaml);
  put(dir, NEUTRAL_MANIFEST, runtimeYaml);
  const cal = { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test" };
  put(dir, NEUTRAL_CALIBRATION, `${JSON.stringify(cal, null, 2)}\n`);
  put(dir, LEGACY_CALIBRATION, `${JSON.stringify(cal, null, 2)}\n`);
  put(dir, "project/critical-human-proof.json", JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["push"],
    waivedKinds: [],
    trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }],
  }, null, 2));
  put(dir, "docs/state.md", "# State\n\n## Current state\n\n**Last updated:** 2026-12-11\n**Lifecycle phase:** no active feature\n\n## Next action\n\nNone.\n");
  if (!withAdoption) {
    for (const t of initialGreenfieldMapTargets("fresh")) put(dir, t.path, t.bytes);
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
    oldModules: [makeModule("engine"), makeModule("api")],
    activeProfile: "feature",
    activeDesign: makeDesign([makeModule("api")]),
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
    activeDesign: makeDesign([makeModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })]),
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
    activeDesign: makeDesign([makeModule("engine", { authorityEffects: ["writes-disk"] })]),
  });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: miniBadAuth.root, planPath: miniBadAuth.planPath, expectedPlanSha256: miniBadAuth.prdSha, profile: "mini" });
    assert.equal(draft.ok, false);
    assert.equal(draft.code, "ARCHITECTURE-DESIGN-RECEIPT-STALE");
    assert.equal(draft.field, "modules[engine].authorityEffects");
  } finally { rmSync(miniBadAuth.root, { recursive: true, force: true }); }

  const drifted = seedClosedMaterializedFixture({
    activeProfile: "mini",
    activeDesign: makeDesign([makeModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })]),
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
    const oldDesign = makeDesign([makeModule("engine")]);
    const oldSpec = "# Old Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | Old works | tests/engine.test.mjs |\n";
    const oldPrd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${sha(oldSpec)} -->\n# Old`, "Old feature.", oldDesign);
    put(dir, "specs/feat-1/spec.md", oldSpec);
    put(dir, "specs/feat-1/prd_feat-1.md", oldPrd);
    const parsedOld = parseArchitectureDesign(oldPrd);
    const oldTargets = architectureDesignTargets(parsedOld);
    for (const t of oldTargets) put(dir, t.path, t.bytes);
    put(dir, "architecture/design-materialization.json", `${JSON.stringify({
      schema: "pipeline.architecture-design-materialization.v1",
      featureId: "feat-1",
      planPath: "specs/feat-1/prd_feat-1.md",
      planSha256: sha(oldPrd),
      specSha256: sha(oldSpec),
      designSha256: sha(`${JSON.stringify(parsedOld, null, 2)}\n`),
      targets: oldTargets.map((t) => ({ path: t.path, sha256: sha(t.bytes) })),
    }, null, 2)}\n`);
    const newSpec = "# New Spec\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | WHEN X, THE SYSTEM SHALL Y. Journeys: a; b. Asserts: ok. | tests/engine.test.mjs |\n";
    const badNewDesign = makeDesign([makeModule("engine", { ownedPaths: ["src/other.mjs"], publicContracts: ["src/other.mjs"] })]);
    const newPrd = prdWithBlock(`${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${sha(newSpec)} -->\n# New`, "Follow-up dropping ownedPath.", badNewDesign);
    put(dir, "specs/feat-2/spec.md", newSpec);
    put(dir, "specs/feat-2/prd_feat-2.md", newPrd);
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
  const mod = await loadStagedArch();
  const grewDesign = makeDesign([makeModule("engine", { ownedPaths: ["src/engine.mjs", "src/helper.mjs"], publicContracts: ["src/engine.mjs", "src/helper.mjs"] })]);
  const miniFix = seedClosedMaterializedFixture({ activeProfile: "mini", activeDesign: grewDesign });
  try {
    const draft = inspectArchitectureDesignDraft({ rootDir: miniFix.root, planPath: miniFix.planPath, expectedPlanSha256: miniFix.prdSha, profile: "mini" });
    assert.equal(draft.ok, true, JSON.stringify(draft));
    assert.equal(draft.required, true);
    const inspected = mod.inspectArchitectureDesign(miniFix.root, null, {});
    assert.equal(inspected.status, "materialization-required", inspected.code);
    assert.equal(inspected.extendsClosedFeature?.featureId, "feat-0");
    const published = mod.materializeArchitectureDesign(miniFix.root, { lock: makeLock(miniFix.root) });
    assert.equal(published.status, "materialized", published.code);
    assert.match(readFileSync(join(miniFix.root, "architecture/map/engine.md"), "utf8"), /src\/helper\.mjs/u);
    assert.equal(mod.inspectArchitectureDesign(miniFix.root, null, {}).status, "materialized");
  } finally { rmSync(miniFix.root, { recursive: true, force: true }); }

  // Negative mini controls: dropping ownedPath, dependency cycle, adding authorityEffects.
  for (const [label, modules] of [
    ["drop ownedPath", [makeModule("engine", { ownedPaths: ["src/helper.mjs"], publicContracts: ["src/helper.mjs"] })]],
    ["cycle", [makeModule("engine", { allowedDependencies: ["shell"] }), makeModule("shell", { allowedDependencies: ["engine"] })]],
    ["add authorityEffects", [makeModule("engine", { authorityEffects: ["network"] })]],
  ]) {
    const bad = seedClosedMaterializedFixture({ activeProfile: "mini", activeDesign: makeDesign(modules) });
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
  const mod = await loadStagedArch();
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
  const mod = await loadStagedArch();
  const baseModules = [makeModule("core", { ownedPaths: ["src/core/**"], publicContracts: ["src/core/index.mjs"], verificationEntryPoints: ["tests/core.test.mjs"] })];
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
    put(root, "architecture/adoption-state.json", `${JSON.stringify({ schema: "pipeline.adoption-state.v1", state: "approved-scoped", scope: ["src/", "tests/", "architecture/", "specs/"] }, null, 2)}\n`);
    const baseTargets = architectureDesignTargets(parseArchitectureDesign(prdWithBlock("# Base", "Base", makeDesign(baseModules, { fitnessModel: existingFitness }))));
    for (const t of baseTargets) {
      if (t.path === "architecture/baseline.json") put(root, t.path, brownfieldBaselineText);
      else if (t.path === "architecture/map/core.md") put(root, t.path, `${t.bytes}${contractNotes}`);
      else put(root, t.path, t.bytes);
    }
    const planPath = "specs/feat-adopted/prd.md";
    const specPath = "specs/feat-adopted/spec.md";
    const prdText = hasBlock ? prdWithBlock("# Adopted Follow-up", "Add UI module.", designInput) : "# Adopted Brownfield PRD\n\nNo design block.\n";
    put(root, planPath, prdText);
    put(root, specPath, "# Spec\n");
    const statePath = join(root, "project/pipeline-state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    delete state.planPresentation;
    state.activeFeature = { id: "feat-adopted", planPath, phase: "design" };
    state.planSubmission = { featureId: "feat-adopted", planPath, planSha256: sha(prdText), specPath, specSha256: sha("# Spec\n"), profile };
    state.planApproval = { schema: "pipeline.plan-approval.v7", poGateAuthority: { planPath, specPath } };
    state.continuity = { featureId: "feat-adopted", authority: { prd: { path: planPath, sha256: sha(prdText) }, spec: { path: specPath, sha256: sha("# Spec\n") } } };
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    return { root, planPath, prdSha: sha(prdText) };
  }

  const uiModule = makeModule("ui", { ownedPaths: ["src/ui/**"], publicContracts: ["src/ui/view.mjs"], allowedDependencies: ["core"], verificationEntryPoints: ["tests/ui.test.mjs"] });
  const validAdditive = makeDesign([...baseModules, uiModule], {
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
    const published = mod.materializeArchitectureDesign(ok.root, { lock: makeLock(ok.root) });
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
  assert.equal(followup.diagnoseAdditiveExtensionFailure([makeModule("engine")], [makeModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })], { allowOwnedPathsGrowth: true }), null);
  assert.equal(followup.diagnoseAdditiveExtensionFailure([makeModule("engine")], [makeModule("engine", { ownedPaths: ["src/engine.mjs", "src/extra.mjs"] })], { allowOwnedPathsGrowth: false })?.field, "modules[engine].ownedPaths");
});
