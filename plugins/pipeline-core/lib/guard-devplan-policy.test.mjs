// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { completedFeaturePackageEditDenial, devPlanGateVerdict, evaluateStagedDevPlanPaths, isCriticScratchNotesPath, noActiveFeatureProductEditAdvisory } from "./guard-devplan-policy.mjs";

function lifecycleFixture({ phase = "design", planApproved = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "staged-devplan-policy-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"),
    "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: "staged-fixture", planPath: ".claude/plans/plan.md", phase },
    planApproved,
  }));
  return root;
}

test("C21F: a feature package at verifying or completed refuses a hand edit and names the one-shot route; earlier states and other files stay with the gate", () => {
  const root = mkdtempSync(join(tmpdir(), "package-hand-edit-"));
  try {
    mkdirSync(join(root, "specs", "feature-abc"), { recursive: true });
    const manifest = join(root, "specs", "feature-abc", "lifecycle.json");
    for (const state of ["verifying", "completed"]) {
      writeFileSync(manifest, JSON.stringify({ state }));
      for (const filePath of ["specs/feature-abc/lifecycle.json", manifest, "specs\\feature-abc\\lifecycle.json"]) {
        const result = devPlanGateVerdict({ filePath, projectDir: root });
        assert.equal(result.verdict, "block", `${state} ${filePath}`);
        assert.match(result.reason, /GUARD-FEATURE-PACKAGE-HAND-EDIT/u);
        assert.match(result.reason, /--one-shot/u);
      }
    }
    for (const state of ["draft", "approved", "implementing"]) {
      writeFileSync(manifest, JSON.stringify({ state }));
      assert.equal(completedFeaturePackageEditDenial("specs/feature-abc/lifecycle.json", root), null, state);
    }
    writeFileSync(manifest, "not json");
    assert.equal(completedFeaturePackageEditDenial("specs/feature-abc/lifecycle.json", root), null, "unreadable stays with the gate");
    writeFileSync(manifest, JSON.stringify({ state: "completed" }));
    assert.equal(completedFeaturePackageEditDenial("specs/feature-abc/spec.md", root), null);
    assert.equal(completedFeaturePackageEditDenial("specs/feature-abc/nested/lifecycle.json", root), null);
    // The commit boundary: the writer's own output at completed is committable, the edit lanes keep the refusal.
    assert.equal(devPlanGateVerdict({ filePath: "specs/feature-abc/lifecycle.json", projectDir: root, stagedCommit: true }).verdict, "allow");
    assert.deepEqual(evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["specs/feature-abc/lifecycle.json"] }), { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
    assert.equal(devPlanGateVerdict({ filePath: "specs/feature-abc/lifecycle.json", projectDir: root }).verdict, "block");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("isCriticScratchNotesPath identifies critic notes and dispatch scratch paths", () => {
  assert.equal(isCriticScratchNotesPath("scratch/dispatch/TASK-1/critic-notes.md"), true);
  assert.equal(isCriticScratchNotesPath("scratch/dispatch/TASK-1/repro.js"), true);
  assert.equal(isCriticScratchNotesPath("scratch/sub/critic-notes.md"), true);
  assert.equal(isCriticScratchNotesPath("src/index.js"), false);
});

test("devPlanGateVerdict unconditionally admits scratch/dispatch/TASK-1/critic-notes.md during all phases", () => {
  const result = devPlanGateVerdict({
    filePath: "scratch/dispatch/TASK-1/critic-notes.md",
    projectDir: process.cwd(),
  });
  assert.equal(result.verdict, "allow");
});

test("staged lifecycle policy blocks indirect implementation and package outputs but preserves allowed ordinary commits", () => {
  const root = lifecycleFixture();
  try {
    const blocked = evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["src/game.js", "package.json"] });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "PIPELINE-STAGED-LIFECYCLE-BLOCKED");
    assert.deepEqual(blocked.findings.map(({ path, code }) => [path, code]), [
      ["src/game.js", "GUARD-DEVPLAN-LIFECYCLE"],
      ["package.json", "GUARD-DEVPLAN-LIFECYCLE"],
    ]);

    const ordinary = evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["docs/notes.md", "scratch/generated.json"] });
    assert.deepEqual(ordinary, { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C31 L5: the onboarding seeds a root README.md; the scaffold commit in a draft lifecycle must never be refused for it (the G20-52 failure of VERSION).
// Exactly the ONE root file is admitted: a nested or suffixed README stays implementation.
test("the onboarding-seeded root README.md is committable and writable in a draft lifecycle; nothing README-like beside it is", () => {
  const root = lifecycleFixture();
  try {
    assert.deepEqual(evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["README.md"] }), { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
    assert.deepEqual(evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["README.md", "backlog/README.md", "docs/adr/README.txt", "VERSION"] }), { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
    for (const path of ["sub/README.md", "README.md.bak", "src/README.md", "README.txt"]) {
      const result = evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: [path] });
      assert.equal(result.code, "PIPELINE-STAGED-LIFECYCLE-BLOCKED", path);
    }
    assert.equal(devPlanGateVerdict({ filePath: "README.md", projectDir: root }).verdict, "allow");
    assert.equal(devPlanGateVerdict({ filePath: "README.md", projectDir: root, stagedCommit: true }).verdict, "allow");
    assert.equal(devPlanGateVerdict({ filePath: "src/x.mjs", projectDir: root }).verdict, "block");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the generated Codex projection is committable in a draft lifecycle, and no other path under .codex is", () => {
  const root = lifecycleFixture();
  try {
    const generated = [".codex/config.toml", ".codex/agents/implementor.toml", ".codex/agents/critic.toml", ".codex/agents/critic-high-risk.toml" /* C21H, restated in place */, ".codex/agents/consult-advisor.toml"];
    assert.deepEqual(evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: generated }), { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
    for (const path of [".codex/agents/other.toml", ".codex/hooks.mjs", "sub/.codex/config.toml"]) {
      const result = evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: [path] });
      assert.equal(result.code, "PIPELINE-STAGED-LIFECYCLE-BLOCKED", path);
    }
    assert.equal(devPlanGateVerdict({ filePath: ".codex/config.toml", projectDir: root }).verdict, "block", "the write lane stays closed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("staged lifecycle policy adds no independent approval gate after the existing policy allows a source commit", () => {
  const root = lifecycleFixture();
  try {
    const seen = [];
    const result = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: ["src/game.js"],
      devPlanGateVerdictFn(input) { seen.push(input); return { verdict: "allow" }; },
    });
    assert.deepEqual(result, { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });
    assert.deepEqual(seen, [{ filePath: "src/game.js", projectDir: root, stagedCommit: true }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("staged lifecycle policy independently refuses disabling hooks and fails closed on incomplete observations", () => {
  const root = lifecycleFixture();
  try {
    const disabled = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [".claude/settings.json"],
      stagedContentByPath: { ".claude/settings.json": '{"disableAllHooks":true}\n' },
      baselineContentByPath: { ".claude/settings.json": null },
    });
    assert.equal(disabled.ok, false);
    assert.equal(disabled.code, "PIPELINE-STAGED-LIFECYCLE-BLOCKED");
    assert.equal(disabled.findings[0].code, "PIPELINE-HOOKS-DISABLE-FORBIDDEN");

    const enabled = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [".claude/settings.json"],
      stagedContentByPath: { ".claude/settings.json": '{"disableAllHooks":false}\n' },
      baselineContentByPath: { ".claude/settings.json": null },
    });
    assert.deepEqual(enabled, { ok: true, code: "PIPELINE-STAGED-LIFECYCLE-ALLOW", findings: [] });

    for (const invalid of [
      evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["../outside.js"] }),
      evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: [".claude/settings.json"] }),
      evaluateStagedDevPlanPaths({ projectDir: root, stagedPaths: ["src/game.js"], devPlanGateVerdictFn() { throw new Error("unavailable"); } }),
    ]) {
      assert.equal(invalid.ok, false);
      assert.equal(invalid.code, "PIPELINE-STAGED-LIFECYCLE-UNAVAILABLE");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("staged settings preserve hook authority while allowing unrelated settings and detect deletion", () => {
  const root = lifecycleFixture();
  const path = ".claude/settings.local.json";
  const baseline = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Write", hooks: [{ command: "node guard.mjs" }] }] }, permissions: { allow: [] } });
  try {
    const unrelatedChange = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [path],
      baselineContentByPath: { [path]: baseline },
      stagedContentByPath: { [path]: JSON.stringify({ hooks: JSON.parse(baseline).hooks, permissions: { allow: ["Bash"] } }) },
    });
    assert.equal(unrelatedChange.ok, true);

    const replaced = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [path],
      baselineContentByPath: { [path]: baseline },
      stagedContentByPath: { [path]: JSON.stringify({ permissions: { allow: [] } }) },
    });
    assert.equal(replaced.ok, false);
    assert.equal(replaced.findings[0].code, "PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN");

    const deleted = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [path],
      baselineContentByPath: { [path]: baseline },
      stagedContentByPath: { [path]: null },
    });
    assert.equal(deleted.ok, false);
    assert.equal(deleted.findings[0].code, "PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN");

    const firstPermissions = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [path],
      baselineContentByPath: { [path]: null },
      stagedContentByPath: { [path]: JSON.stringify({ permissions: { allow: ["Bash"] } }) },
    });
    assert.equal(firstPermissions.ok, true, "a first settings file with no hook authority is not a new gate");

    const firstHooks = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: [path],
      baselineContentByPath: { [path]: null },
      stagedContentByPath: { [path]: JSON.stringify({ hooks: { PreToolUse: ["unverified hook"] } }) },
    });
    assert.equal(firstHooks.ok, false);
    assert.equal(firstHooks.findings[0].code, "PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C34-F2 (ADR-0113): devPlanGateVerdict permanently blocks closed-feature PRD/spec/acceptance and warns on product edits without activeFeature while keeping close commits unblocked", async () => {
  const { devPlanGateVerdict } = await import("./guard-devplan-policy.mjs");
  const root = mkdtempSync(join(tmpdir(), "devplan-c34-f2-"));
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      planApproved: false,
      closedFeatures: [{ id: "closed-one", planPath: "specs/closed-one/prd.md", closedAt: "2026-11-21T00:00:00.000Z" }],
    }));

    for (const sealed of ["specs/closed-one/prd.md", "specs/closed-one/spec.md", "specs/closed-one/acceptance.md", "specs/closed-one/evidence/human-acceptance.md"]) {
      const res = devPlanGateVerdict({ filePath: sealed, projectDir: root });
      assert.equal(res.verdict, "block", sealed);
      assert.match(res.reason, /GUARD-CLOSED-FEATURE-ARTIFACT/u);
    }

    const closeCommit = evaluateStagedDevPlanPaths({
      projectDir: root,
      stagedPaths: ["specs/closed-one/acceptance.md", "docs/state.md"],
    });
    assert.equal(closeCommit.ok, true, "staged close commit of acceptance.md and handover stays unblocked");

    // QG-04 restatement (ADR-0119 supersedes ADR-0113 Decision 2, second bullet): the no-active-feature product edit is refused.
    const productEdit = devPlanGateVerdict({ filePath: "src/app.mjs", projectDir: root });
    assert.equal(productEdit.verdict, "block");
    assert.match(productEdit.reason, /GUARD-DEVPLAN-NO-ACTIVE-FEATURE/u);
    assert.match(productEdit.reason, /set-feature --id <id> --plan-path specs\/<id>\/prd\.md/u);
    assert.match(productEdit.reason, /submit-plan --by <name> --profile mini/u);
    assert.match(productEdit.reason, /signature/u);
    assert.doesNotMatch(productEdit.reason, /po-authority-acknowledge-plan/u, "a closed feature frees the profile: the mini route is runnable");

    for (const between of ["docs/state.md", "backlog/items/x.md", "specs/next-feat/spec.md", "README.md", "HISTORY.md"]) {
      const res = devPlanGateVerdict({ filePath: between, projectDir: root });
      assert.equal(res.verdict, "allow", between);
      assert.equal(res.advisory, undefined, `${between} stays silent between features`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function noFeatureFixture(mode, state = { schema: "pipeline.state.v0" }) {
  const root = mkdtempSync(join(tmpdir(), "no-feature-policy-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), `schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: ${mode}\n    type: human\n`);
  writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify(state));
  return root;
}

test("F23 (ADR-0119): a no-feature product edit is refused in blocking mode, warned in warn mode, and the lanes that stay unchanged stay unchanged", () => {
  const blocking = noFeatureFixture("blocking");
  const warn = noFeatureFixture("warn");
  try {
    const refused = devPlanGateVerdict({ filePath: "src/app.mjs", projectDir: blocking });
    assert.equal(refused.verdict, "block");
    assert.match(refused.reason, /^BLOCKED \(guard-devplan, plugin pipeline-core\): GUARD-DEVPLAN-NO-ACTIVE-FEATURE/u);
    const absolute = devPlanGateVerdict({ filePath: join(blocking, "src", "app.mjs"), projectDir: blocking });
    assert.equal(absolute.verdict, "block");
    // Warn mode keeps the admission with the warning, as the active-feature branch does; the shell lane reads `advisory`.
    const warned = devPlanGateVerdict({ filePath: "src/app.mjs", projectDir: warn });
    assert.equal(warned.verdict, "allow");
    assert.equal(warned.advisoryCode, "GUARD-DEVPLAN-NO-ACTIVE-FEATURE");
    assert.match(warned.advisory, /WARNING/u);
    // Opaque scripts and package managers (forceLifecycleGate) and the commit lane (stagedCommit) are not part of the refusal (ADR-0119 Decision 4).
    assert.equal(devPlanGateVerdict({ filePath: "src/app.mjs", projectDir: blocking, forceLifecycleGate: true }).verdict, "allow");
    assert.equal(devPlanGateVerdict({ filePath: "src/app.mjs", projectDir: blocking, stagedCommit: true }).verdict, "allow");
    assert.equal(evaluateStagedDevPlanPaths({ projectDir: blocking, stagedPaths: ["src/app.mjs"] }).ok, true);
    // The silent paths of ADR-0113 stay silent.
    for (const silent of ["docs/state.md", "backlog/items/x.md", "specs/next/spec.md", ".claude/notes.md", ".agent-pipeline/x.json", "scratch/x.mjs", "telemetry/t.jsonl", "HISTORY.md"]) {
      const res = devPlanGateVerdict({ filePath: silent, projectDir: blocking });
      assert.equal(res.verdict, "allow", silent);
      assert.equal(res.advisory, undefined, silent);
    }
  } finally {
    rmSync(blocking, { recursive: true, force: true });
    rmSync(warn, { recursive: true, force: true });
  }
});

test("F23 (ADR-0119 Decision 5): the refusal names the PO profile change while the profile is still the onboarding intake profile, and the mini route otherwise", () => {
  const root = noFeatureFixture("blocking");
  try {
    const gate = { mode: "blocking" };
    const locked = noActiveFeatureProductEditAdvisory("src/a.mjs", "src/a.mjs", gate, { state: { schema: "pipeline.state.v0" }, projectDir: root, readIntakeProfile: () => "standard" });
    assert.equal(locked.blocking, true);
    assert.match(locked.text, /po-authority-acknowledge-plan/u);
    assert.match(locked.text, /--profile mini/u);
    assert.match(locked.text, /set-feature --id <id> --plan-path specs\/<id>\/prd\.md/u);
    const intakeMini = noActiveFeatureProductEditAdvisory("src/a.mjs", "src/a.mjs", gate, { state: { schema: "pipeline.state.v0" }, projectDir: root, readIntakeProfile: () => "mini" });
    assert.doesNotMatch(intakeMini.text, /po-authority-acknowledge-plan/u);
    assert.match(intakeMini.text, /submit-plan --by <name> --profile mini/u);
    const unreadable = noActiveFeatureProductEditAdvisory("src/a.mjs", "src/a.mjs", gate, { state: { schema: "pipeline.state.v0" }, projectDir: root, readIntakeProfile: () => { throw new Error("unreadable"); } });
    assert.match(unreadable.text, /submit-plan --by <name> --profile mini/u, "an unreadable intake never makes the refusal unrunnable");
    const afterClose = noActiveFeatureProductEditAdvisory("src/a.mjs", "src/a.mjs", gate, { state: { schema: "pipeline.state.v0", selectedProfile: "standard", closedFeatures: [{ id: "x" }] }, projectDir: root, readIntakeProfile: () => "standard" });
    assert.doesNotMatch(afterClose.text, /po-authority-acknowledge-plan/u);
    const warnText = noActiveFeatureProductEditAdvisory("src/a.mjs", "src/a.mjs", { mode: "warn" }, { state: { schema: "pipeline.state.v0" }, projectDir: root, readIntakeProfile: () => "mini" });
    assert.equal(warnText.blocking, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
