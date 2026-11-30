#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { after } from "node:test";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

import {
  applyInstall,
  applyDecline,
  applyRemoval,
  DECLINE_MARKER_SCHEMA,
  planInstall,
  planDecline,
  planRemoval,
} from "./commit-msg-hook-install.mjs";
import { applyInstall as applyPreCommitInstall } from "./pre-commit-hook-install.mjs";
const completionCases = [];
function test(name, optionsOrRun, possibleRun) {
  const options = typeof optionsOrRun === "function" ? {} : optionsOrRun ?? {};
  const run = typeof optionsOrRun === "function" ? optionsOrRun : possibleRun;
  if (typeof name !== "string" || typeof run !== "function") throw new TypeError("invalid callback registration");
  const entry = { id: "CMI" + String(completionCases.length + 1).padStart(3, "0"), name, run };
  if (options.skip === true) entry.mode = "skip";
  if (options.todo === true) entry.mode = "todo";
  completionCases.push(entry);
}


// TR-J-T3 (TOILRES T44/T58): applyInstall inventories the plugin root twice (publishGitHookRuntimeSnapshot), so a
// parallel writer into the LIVE tree fails these cases with GHS-SOURCE-DRIFT. Without an explicit lib-dir override
// the suite therefore snapshots a frozen copy of the plugin root, made once at load and removed in after().
const LIVE_PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FROZEN_PLUGIN_ROOT = process.env.PIPELINE_CORE_TEST_PLUGIN_LIB_DIR === undefined
  ? mkdtempSync(join(tmpdir(), "commit-msg-hook-plugin-"))
  : null;
if (FROZEN_PLUGIN_ROOT !== null) {
  cpSync(LIVE_PLUGIN_ROOT, FROZEN_PLUGIN_ROOT, { recursive: true });
  after(() => { rmSync(FROZEN_PLUGIN_ROOT, { recursive: true, force: true, maxRetries: 3 }); });
}
const PLUGIN_LIB_DIR = process.env.PIPELINE_CORE_TEST_PLUGIN_LIB_DIR ?? join(FROZEN_PLUGIN_ROOT, "lib");
if (FROZEN_PLUGIN_ROOT !== null) {
  // Proof that the copy, not the live tree, is what the install cases snapshot.
  assert.ok(PLUGIN_LIB_DIR.startsWith(FROZEN_PLUGIN_ROOT), "PLUGIN_LIB_DIR must lie under the frozen plugin copy");
  assert.notEqual(PLUGIN_LIB_DIR, join(LIVE_PLUGIN_ROOT, "lib"), "PLUGIN_LIB_DIR must not be the live lib dir");
  assert.ok(existsSync(join(PLUGIN_LIB_DIR, "git-hook-runtime-snapshot.mjs")), "the frozen copy must carry the snapshot module");
  process.stderr.write(`# frozen plugin copy in use: ${basename(FROZEN_PLUGIN_ROOT)}\n`);
}

function enrollFixture(dir) {
  const controller = createGovernanceScopeController({hostStateRoot:join(dir, '.git', 'fixture-host-state')});
  const plan = controller.planDecision({rootDir:dir, decision:'enroll', by:'disposable-hook-installer-fixture'});
  assert.equal(controller.applyDecision(plan, {activate:true, planSha256:plan.planSha256}).state, 'active');
}

// Every fixture directory this suite creates is recorded here and removed once in after();
// PIPELINE_KEEP_TEST_HOMES=1 keeps them for diagnosis (docs/operating-tools.md).
const FIXTURE_DIRS = [];
after(() => {
  if (process.env.PIPELINE_KEEP_TEST_HOMES === "1") return;
  for (const fixtureDir of FIXTURE_DIRS) rmSync(fixtureDir, { recursive: true, force: true, maxRetries: 3 });
});

function freshRepo(name) {
  const dir = mkdtempSync(join(tmpdir(), `commit-msg-hook-${name}-`));
  FIXTURE_DIRS.push(dir);
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8", timeout: 20_000 });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  assert.equal(git("config", "user.email", "fixture@example.invalid").status, 0);
  assert.equal(git("config", "user.name", "Fixture Human").status, 0);
  enrollFixture(dir);
  return { dir, git };
}

function hookPath(dir) {
  return spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-path", "hooks/commit-msg"], {
    cwd: dir,
    encoding: "utf8",
  }).stdout.trim();
}

function commitWithMessage(dir, git, message) {
  writeFileSync(join(dir, "content.txt"), `${Math.random()}\n`, { flag: "a" });
  assert.equal(git("add", "content.txt").status, 0);
  const path = join(dir, "message.txt");
  writeFileSync(path, message);
  return git("commit", "-F", path);
}

function install(dir) {
  const result = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(result.status, "installed");
  return result;
}

function writeTrailerPolicy(dir, mode) {
  const configDir = join(dir, "project");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "guard-config.json"), `${JSON.stringify({ commitTrailerPolicy: mode }, null, 2)}\n`);
}

test("installed hook allows a valid contiguous Pipeline provenance block", () => {
  const { dir, git } = freshRepo("valid");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: valid\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(result.status, 0, result.stderr);
});

test("installed shim treats shell syntax, apostrophes, whitespace and newlines in its path as literal bytes", () => {
  const dir = mkdtempSync(join(
    tmpdir(),
    "commit-msg path ' $(touch${IFS}SHIM_SENTINEL) `touch${IFS}BACKTICK_SENTINEL` $SHIM_EXPANSION line\nnext-",
  ));
  FIXTURE_DIRS.push(dir);
  const git = (...args) => spawnSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    timeout: 20_000,
    env: { ...process.env, SHIM_EXPANSION: "EXPANDED" },
  });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  assert.equal(git("config", "user.email", "fixture@example.invalid").status, 0);
  assert.equal(git("config", "user.name", "Fixture Human").status, 0);
  install(dir);

  const result = commitWithMessage(dir, git, "feat: literal shim path\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dir, "SHIM_SENTINEL")), false, "dollar-paren substitution must not execute");
  assert.equal(existsSync(join(dir, "BACKTICK_SENTINEL")), false, "backtick substitution must not execute");
  assert.equal(existsSync(join(dir, "EXPANDED")), false, "shell variables in the path must not expand");
});

test("installed hook blocks provenance split by a blank line", () => {
  const { dir, git } = freshRepo("split");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: split\n\nDispatch: stage-0 (elephant)\n\nAI-Assisted: true\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT-03-DISPATCH-MISSING/);
});

for (const [name, message, expected] of [
  ["marker-only", "feat: marker\n\nAI-Assisted: true\n", /GIT-03-DISPATCH-MISSING/],
  ["dispatch-only", "feat: dispatch\n\nDispatch: stage-0 \(elephant\)\n", /GIT-03-MARKER-MISSING/],
]) {
  test(`installed hook blocks ${name} provenance`, () => {
    const { dir, git } = freshRepo(name);
    install(dir);
    const result = commitWithMessage(dir, git, message);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expected);
  });
}

test("installed hook blocks provider and session correlation", () => {
  const { dir, git } = freshRepo("correlation");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: leaked context\n\nSession-Id: private-run\nCo-Authored-By: Codex <bot@example.invalid>\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT-03-CORRELATION-TRAILER/);
  assert.match(result.stderr, /GIT-03-PROVIDER-COAUTHOR/);
});

test("installed hook blocks an unprovenanced commit in a Pipeline-managed repository", () => {
  const { dir, git } = freshRepo("human");
  install(dir);
  const result = commitWithMessage(dir, git, "docs: written by a person\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT-03-MARKER-MISSING/);
  assert.match(result.stderr, /GIT-03-DISPATCH-MISSING/);
  // C72b R2: the marker refusal names the one-command form too (the same text the guard-git refusal prints).
  assert.match(result.stderr, /GIT-03-MARKER-MISSING: no exact `AI-Assisted: true` entry[^\n]*--trailer "AI-Assisted: true" --trailer "Dispatch: <id>"/);
  assert.match(result.stderr, /GIT-03-MARKER-MISSING: [^\n]*Dispatch: stage-0 \(elephant\)/);
});

test("installed hook blocks a shell-script-wrapped commit without Pipeline provenance", () => {
  const { dir, git } = freshRepo("script-bypass");
  install(dir);
  const script = join(dir, "bypass.sh");
  writeFileSync(script, "#!/bin/sh\ngit commit --allow-empty -m 'chore: bypass'\n");
  const result = spawnSync("bash", [script], { cwd: dir, encoding: "utf8", timeout: 20_000 });
  assert.notEqual(result.status, 0, result.stderr);
  assert.match(result.stderr, /GIT-03-MARKER-MISSING/);
  assert.match(result.stderr, /GIT-03-DISPATCH-MISSING/);
  assert.equal(git("log", "--format=%s", "-1").stdout.trim(), "", "the wrapper must not create a commit");
});

test("absent policy defaults to blocking incomplete signaled provenance", () => {
  const { dir, git } = freshRepo("default-blocking");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: incomplete\n\nAI-Assisted: true\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT-03-DISPATCH-MISSING/);
});

test("warn policy reports incomplete signaled provenance but allows the commit", () => {
  const { dir, git } = freshRepo("warn");
  writeTrailerPolicy(dir, "warn");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: migrating\n\nAI-Assisted: true\n");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /WARN .*GIT-03-DISPATCH-MISSING.*commitTrailerPolicy is warn/s);
});

test("off policy does not produce provenance findings", () => {
  const { dir, git } = freshRepo("off");
  writeTrailerPolicy(dir, "off");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: explicitly disabled\n\nAI-Assisted: true\n");
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /GIT-03-DISPATCH-MISSING|WARN/);
});

test("off policy still blocks provider and session correlation", () => {
  const { dir, git } = freshRepo("off-correlation");
  writeTrailerPolicy(dir, "off");
  install(dir);
  const result = commitWithMessage(dir, git, "feat: correlation is never configurable\n\nSession-Id: private-run\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GIT-03-CORRELATION-TRAILER/);
});

test("applyInstall refuses a foreign commit-msg hook without changing it", () => {
  const { dir } = freshRepo("foreign");
  const path = hookPath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const foreign = "#!/bin/sh\necho foreign\n";
  writeFileSync(path, foreign);
  chmodSync(path, 0o755);
  const result = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(result.status, "refused-foreign-hook");
  assert.equal(readFileSync(path, "utf8"), foreign);
});

test("install, managed upgrade and removal preserve ownership checks", () => {
  const { dir } = freshRepo("lifecycle");
  assert.equal(planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "ready");
  const first = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(first.status, "installed");
  // TR-J-T3: the currentness check of an installed marker reads the source tree, so it must read the same frozen copy.
  assert.equal(planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "ready-to-upgrade");
  const second = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(second.status, "upgraded");
  assert.equal(planRemoval({ rootDir: dir }).status, "ready");
  assert.equal(applyRemoval({ rootDir: dir }).status, "removed");
  assert.equal(existsSync(first.hookPath), false);
  assert.equal(existsSync(first.implPath), false);
  assert.equal(planRemoval({ rootDir: dir }).status, "nothing-to-remove");
});

test("commit hook: the feature package a writer moved to completed is committable (C21F guards the edit, not the writer's commit)", () => {
  const { dir, git } = freshRepo("staged-completed-package");
  install(dir);
  mkdirSync(join(dir, "specs", "feature-abc"), { recursive: true });
  writeFileSync(join(dir, "specs", "feature-abc", "lifecycle.json"), `${JSON.stringify({ state: "completed" })}\n`);
  assert.equal(git("add", "specs/feature-abc/lifecycle.json").status, 0);
  const committed = git("commit", "-m", "chore(pipeline): record the feature close\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(committed.status, 0, committed.stderr);
  assert.doesNotMatch(committed.stderr, /GUARD-FEATURE-PACKAGE-HAND-EDIT/);
});

test("commit hook blocks unapproved staged implementation paths but still permits documentation", () => {
  const { dir, git } = freshRepo("staged-lifecycle");
  install(dir);
  mkdirSync(join(dir, ".claude"), { recursive: true });
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  writeFileSync(join(dir, ".claude", "pipeline-state.json"), `${JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: "fixture", planPath: ".claude/plans/p.md", phase: "design" },
    planApproved: false,
  })}\n`);
  writeFileSync(join(dir, "src", "game.js"), "export const value = 1;\n");
  writeFileSync(join(dir, "docs", "notes.md"), "ordinary documentation remains allowed\n");
  const commitWithStagedMessage = (message) => {
    const path = join(dir, "message.txt");
    writeFileSync(path, message);
    return git("commit", "-F", path);
  };
  assert.equal(git("add", ".claude/pipeline.yaml", ".claude/pipeline-state.json", "src/game.js").status, 0);
  const denied = commitWithStagedMessage("feat: blocked implementation\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /GUARD-DEVPLAN-LIFECYCLE/);
  assert.match(denied.stderr, /not committable in the current lifecycle\. The commit message is not the problem/);
  assert.doesNotMatch(denied.stderr, /violates GIT-03/);

  assert.equal(git("reset", "-q").status, 0);
  assert.equal(git("add", ".claude/pipeline.yaml", ".claude/pipeline-state.json", "docs/notes.md").status, 0);
  const allowed = git("commit", "-m", "docs: ordinary documentation\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(allowed.status, 0, allowed.stderr);

  writeFileSync(join(dir, ".claude", "settings.json"), `${JSON.stringify({ disableAllHooks: true })}\n`);
  assert.equal(git("add", ".claude/settings.json").status, 0);
  writeFileSync(join(dir, ".claude", "settings.json"), `${JSON.stringify({ disableAllHooks: false })}\n`);
  const stagedSettings = commitWithStagedMessage("fix: reject staged hook disablement\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.notEqual(stagedSettings.status, 0);
  assert.match(stagedSettings.stderr, /PIPELINE-HOOKS-DISABLE-FORBIDDEN/);
});

// C68 D2 (R1, AC-239): the commit-msg hook measures the staged diff of a `Dispatch: stage-0 (elephant)` commit.
function stage0Fixture(name, { activeFeature }) {
  const { dir, git } = freshRepo(name);
  install(dir);
  for (const sub of ["src", "docs"]) mkdirSync(join(dir, sub), { recursive: true });
  // `activeFeature: false` seeds a blocking dev-plan gate with no feature in state; `true` leaves the project without a gate manifest.
  if (activeFeature === false) {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
    writeFileSync(join(dir, ".claude", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", closedFeatures: [] })}\n`);
    assert.equal(git("add", ".claude/pipeline.yaml", ".claude/pipeline-state.json").status, 0);
    const seeded = git("commit", "-m", "chore: seed the fixture\n\nAI-Assisted: true\nDispatch: administrative (elephant)\n", "--no-verify");
    assert.equal(seeded.status, 0, seeded.stderr);
  }
  const commitStage0 = (paths, env = {}) => {
    const path = join(dir, "message.txt");
    writeFileSync(path, "feat: a stage-0 change\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
    assert.equal(git("add", ...paths).status, 0);
    return spawnSync("git", ["commit", "-F", path], { cwd: dir, encoding: "utf8", timeout: 20_000, env: { ...process.env, ...env } });
  };
  return { dir, git, commitStage0 };
}

test("stage-0 commit: more than 3 non-exempt files is refused with the typed code and the Goldfish repair", () => {
  const { dir, commitStage0 } = stage0Fixture("stage0-files", { activeFeature: true });
  const paths = ["a.js", "b.js", "c.js", "d.js"];
  for (const name of paths) writeFileSync(join(dir, name), "export const v = 1;\n");
  const refused = commitStage0(paths);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
  assert.match(refused.stderr, /4 non-exempt file\(s\)/);
  assert.match(refused.stderr, /dispatch a Goldfish worker/);
});

test("stage-0 commit: more than 60 changed lines is refused, within-bound and exempt-only commits are admitted", () => {
  const { dir, git, commitStage0 } = stage0Fixture("stage0-lines", { activeFeature: true });
  writeFileSync(join(dir, "big.js"), `${Array.from({ length: 61 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`);
  const refused = commitStage0(["big.js"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
  assert.match(refused.stderr, /61 line\(s\)/);
  assert.equal(git("reset", "-q").status, 0);
  writeFileSync(join(dir, "big.js"), `${Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`);
  const within = commitStage0(["big.js"]);
  assert.equal(within.status, 0, within.stderr);
  // Exempt paths (docs/) are not counted: 200 lines of documentation plus one source file stays inside the bound.
  writeFileSync(join(dir, "docs", "long.md"), `${Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n")}\n`);
  writeFileSync(join(dir, "small.js"), "export const s = 1;\n");
  const exempt = commitStage0(["docs/long.md", "small.js"]);
  assert.equal(exempt.status, 0, exempt.stderr);
});

test("stage-0 commit: no environment variable or message text waives the footprint check", () => {
  const { dir, commitStage0 } = stage0Fixture("stage0-no-waiver", { activeFeature: true });
  const paths = ["a.js", "b.js", "c.js", "d.js"];
  for (const name of paths) writeFileSync(join(dir, name), "export const v = 1;\n");
  const refused = commitStage0(paths, { PIPELINE_APPLY_PATCH_PATHS: JSON.stringify(paths), PIPELINE_APPLY_PATCH_LINES: "0", PIPELINE_STAGE0_EXEMPT: "1", PIPELINE_PO_APPLY: "1" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
});

test("stage-0 commit: a product path with no active feature is refused, a documentation path is admitted", () => {
  const { dir, commitStage0 } = stage0Fixture("stage0-no-feature", { activeFeature: false });
  writeFileSync(join(dir, "src", "game.js"), "export const value = 1;\n");
  const refused = commitStage0(["src/game.js"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE/);
  assert.match(refused.stderr, /GUARD-DEVPLAN-NO-ACTIVE-FEATURE/);
  assert.equal(spawnSync("git", ["reset", "-q"], { cwd: dir }).status, 0);
  writeFileSync(join(dir, "docs", "notes.md"), "documentation\n");
  const admitted = commitStage0(["docs/notes.md"]);
  assert.equal(admitted.status, 0, admitted.stderr);
});

test("a commit under another binding is not measured by the stage-0 check", () => {
  const { dir, git } = stage0Fixture("stage0-other-binding", { activeFeature: true });
  const paths = ["a.js", "b.js", "c.js", "d.js"];
  for (const name of paths) writeFileSync(join(dir, name), "export const v = 1;\n");
  assert.equal(git("add", ...paths).status, 0);
  const path = join(dir, "message.txt");
  writeFileSync(path, "feat: four files under the design binding\n\nAI-Assisted: true\nDispatch: design (elephant)\n");
  const result = git("commit", "-F", path);
  assert.doesNotMatch(result.stderr, /GIT-03-STAGE0/);
});

// C68 D11 (R1, AC-239, PO tile 2026-11-27): the COMMIT-TIME check alone treats the Pipeline-generated governance files as exempt.
const SCAFFOLD_SET = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".gitignore", ".gitattributes", "architecture/baseline.json", "architecture/fitness-model.json", "architecture/map/application.md", "architecture/map/index.md", "architecture/map/inventory.json"];

function writeScaffoldSet(dir) {
  for (const rel of SCAFFOLD_SET) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), `${Array.from({ length: 30 }, (_, i) => `generated ${rel} ${i}`).join("\n")}\n`);
  }
}

test("stage-0 commit: the measured consumer scaffold set (governance files and architecture/) commits under a stage-0 trailer", () => {
  const { dir, commitStage0 } = stage0Fixture("stage0-scaffold", { activeFeature: false });
  writeScaffoldSet(dir);
  const admitted = commitStage0(SCAFFOLD_SET);
  assert.equal(admitted.status, 0, admitted.stderr);
});

test("stage-0 commit: a product part over the bound next to the scaffold set is still refused, and the scaffold files are not counted", () => {
  const { dir, git, commitStage0 } = stage0Fixture("stage0-scaffold-product", { activeFeature: true });
  writeScaffoldSet(dir);
  const products = ["a.js", "b.js", "c.js", "d.js"];
  for (const name of products) writeFileSync(join(dir, name), "export const v = 1;\n");
  const refused = commitStage0([...SCAFFOLD_SET, ...products]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
  assert.match(refused.stderr, /4 non-exempt file\(s\)/);
  assert.equal(git("reset", "-q").status, 0);
  writeFileSync(join(dir, "big.js"), `${Array.from({ length: 61 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`);
  const tooLong = commitStage0([...SCAFFOLD_SET, "big.js"]);
  assert.notEqual(tooLong.status, 0);
  assert.match(tooLong.stderr, /61 line\(s\)/);
  assert.equal(git("reset", "-q").status, 0);
  const within = commitStage0([...SCAFFOLD_SET, "a.js", "b.js", "c.js"]);
  assert.equal(within.status, 0, within.stderr);
});

test("stage-0 commit: the governance exemption is exact (a nested AGENTS.md, a lookalike directory, a script or a test file is product)", async () => {
  const { isStage0CommitExemptPath, isStage0ExemptPath } = await import("../lib/stage0-commit-footprint.mjs");
  for (const rel of SCAFFOLD_SET) assert.equal(isStage0CommitExemptPath(rel), true, rel);
  // C68 D12: the D11 pin listed the root `README.md` as product. The PO tile of 2026-11-27 supersedes that: the onboarding writes the root README.md, so
  // it is exempt (exactly the root file; `packages/a/README.md` below and the nested lookalikes of CMI026 stay counted).
  for (const rel of ["packages/a/AGENTS.md", "packages/a/README.md", "src/architecture/x.js", "architecture.js", "scripts/gen.mjs", "lib/x.test.mjs", "package.json", ".gitignore.bak", "src/.gitignore"]) {
    assert.equal(isStage0CommitExemptPath(rel), false, rel);
  }
  // The commit-time predicate extends the shared one and keeps its exemptions.
  assert.equal(isStage0CommitExemptPath("docs/a.md"), true);
  assert.equal(isStage0CommitExemptPath("scratch/a.js", { allowPlainScratch: true }), true);
  // The shared predicate (the Edit-time tripwire's rule) is NOT widened.
  for (const rel of SCAFFOLD_SET) assert.equal(isStage0ExemptPath(rel, { allowPlainScratch: true }), false, rel);
});

// C68A (AC-239): the audit bundle the close itself writes under audit-bundles/<feature>/<commit>/ is evidence of a candidate, exempt at commit time only.
const AUDIT_BUNDLE_SET = Array.from({ length: 38 }, (_, i) => `audit-bundles/feature-abc/0123abcd/file-${i}.json`);
function writeAuditBundle(dir) {
  for (const rel of AUDIT_BUNDLE_SET) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), `${Array.from({ length: 5 }, (_, i) => `{"line":${i}}`).join("\n")}\n`);
  }
}

test("stage-0 commit: the close's audit bundle (38 files under audit-bundles/) with no active feature commits, one product file beside it is still counted", () => {
  const { dir, git, commitStage0 } = stage0Fixture("stage0-audit-bundle", { activeFeature: false });
  writeAuditBundle(dir);
  const admitted = commitStage0(AUDIT_BUNDLE_SET);
  assert.equal(admitted.status, 0, admitted.stderr);
  writeAuditBundle(dir);
  writeFileSync(join(dir, "src", "game.js"), "export const value = 1;\n");
  writeFileSync(join(dir, "audit-bundles", "feature-abc", "0123abcd", "extra.json"), "{}\n");
  const refused = commitStage0(["audit-bundles/feature-abc/0123abcd/extra.json", "src/game.js"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE.*"src\/game\.js"/);
  assert.doesNotMatch(refused.stderr, /product path "audit-bundles\//);
  assert.equal(git("reset", "-q").status, 0);
});

test("stage-0 commit: the audit-bundles exemption is commit-time only and exact", async () => {
  const { isStage0CommitExemptPath, isStage0ExemptPath } = await import("../lib/stage0-commit-footprint.mjs");
  assert.equal(isStage0CommitExemptPath("audit-bundles/feature-abc/0123abcd/manifest.json"), true);
  assert.equal(isStage0ExemptPath("audit-bundles/feature-abc/0123abcd/manifest.json", { allowPlainScratch: true }), false, "the Edit-time tripwire rule is not widened");
  for (const rel of ["src/audit-bundles/x.json", "audit-bundles.js", "my-audit-bundles/x.json"]) assert.equal(isStage0CommitExemptPath(rel), false, rel);
});

// C70-C (AC-264): every commit form the close and the architecture materialization write, against really installed hooks (pre-commit and commit-msg).
// Each form: the file set of that writer, synthetic content of realistic size, the exact message shape that writer produces (code paths in the held-patch notes).
function closeFormFixture(name) {
  const fixture = stage0Fixture(name, { activeFeature: false });
  const preCommit = applyPreCommitInstall({ rootDir: fixture.dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(preCommit.status, "installed", JSON.stringify(preCommit));
  const write = (rel, lines, tag = "x") => {
    mkdirSync(join(fixture.dir, rel, ".."), { recursive: true });
    writeFileSync(join(fixture.dir, rel), `${Array.from({ length: lines }, (_, i) => `{"${tag}":${i}}`).join("\n")}\n`);
    return rel;
  };
  // writerCommitSteps (lib/writer-commit-capability.mjs:48): `git add -- <paths>`, then `git commit -F scratch/commit-msg/writer-output.txt -- <paths>`.
  const commitByWriterFile = (paths, subject) => {
    assert.equal(fixture.git("add", "--", ...paths).status, 0);
    const messageFile = join(fixture.dir, "scratch", "commit-msg", "writer-output.txt");
    mkdirSync(dirname(messageFile), { recursive: true });
    writeFileSync(messageFile, `${subject}\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n`);
    return spawnSync("git", ["commit", "-F", messageFile, "--", ...paths], { cwd: fixture.dir, encoding: "utf8", timeout: 20_000 });
  };
  return { ...fixture, write, commitByWriterFile };
}
const BUNDLE = "audit-bundles/feature-abc/0123abcd4567";
const bundleFiles = (write) => Array.from({ length: 42 }, (_, i) => write(`${BUNDLE}/file-${i}.json`, 60, "bundle"));
const REFUSED_PRODUCT = (write) => write("src/app.js", 100, "product");

test("C70-C close commit (finish-feature.mjs:764): specs, the 42-file audit bundle, handover and open-minor backlog items commit under the writer message file", () => {
  const { dir, write, commitByWriterFile } = closeFormFixture("c70c-close");
  const paths = [...bundleFiles(write), write("specs/feature-abc/lifecycle.json", 20), write("specs/feature-abc/evidence/result.json", 30), write("docs/state.md", 40), write("backlog/items/2026-11-28-open-minor-x.md", 10)];
  assert.ok(paths.length >= 40);
  const admitted = commitByWriterFile(paths, "chore(close): close feature feature-abc");
  assert.equal(admitted.status, 0, admitted.stderr);
  assert.equal(spawnSync("git", ["log", "-1", "--format=%s"], { cwd: dir, encoding: "utf8" }).stdout.trim(), "chore(close): close feature feature-abc");
});

// C70-D (AC-264): finish-feature.mjs:766 adds `.gitleaksignore` to the close commit when the postimage stop wrote an ignore line (C29 C2). The file is NOT exempt as a whole
// (it suppresses secret-scanner findings); at commit time only an append of content-v1 lines naming a feature-evidence or audit-bundle path is admitted (the byte rule the
// Critic carry already uses), and only with no other change of the file. The lines are the writer's real shape: `content-v1:<sha256>:<path>:<rule>:<line>:<column>`.
const IGNORE_DIGEST = "a".repeat(64);
const ignoreLine = (path, line = 300) => `content-v1:${IGNORE_DIGEST}:${path}:generic-api-key:${line}:6111`;
const EVIDENCE_LINE = ignoreLine("specs/feature-abc/evidence/dispatch-projection.json");
const BUNDLE_LINE = ignoreLine(`${BUNDLE}/artifacts/03.json`, 12);
const SOURCE_LEGACY_LINE = ignoreLine("src/legacy.js", 3);
function ignoreFixture(name, prior) {
  const fixture = closeFormFixture(name);
  const ignorePath = join(fixture.dir, ".gitleaksignore");
  if (prior !== null) {
    writeFileSync(ignorePath, prior);
    assert.equal(fixture.git("add", "--", ".gitleaksignore").status, 0);
    const seeded = fixture.git("commit", "-m", "chore: seed the ignore file\n\nAI-Assisted: true\nDispatch: administrative (elephant)\n", "--no-verify");
    assert.equal(seeded.status, 0, seeded.stderr);
  }
  const closeWith = (text, { executable = false } = {}) => {
    writeFileSync(ignorePath, text);
    if (executable) chmodSync(ignorePath, 0o755);
    return fixture.commitByWriterFile([fixture.write("specs/feature-abc/lifecycle.json", 20), ".gitleaksignore"], "chore(close): close feature feature-abc");
  };
  return { ...fixture, ignorePath, closeWith };
}
const IGNORE_REFUSAL = /GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE.*"\.gitleaksignore"/;

test("C70-D close commit with the .gitleaksignore line the close adds (finish-feature.mjs:766) commits with no active feature", () => {
  const { write, commitByWriterFile, dir } = closeFormFixture("c70c-close-gitleaksignore");
  writeFileSync(join(dir, ".gitleaksignore"), `${EVIDENCE_LINE}\n${BUNDLE_LINE}\n`);
  const paths = [write("specs/feature-abc/lifecycle.json", 20), write(`${BUNDLE}/manifest.json`, 60), ".gitleaksignore"];
  const admitted = commitByWriterFile(paths, "chore(close): close feature feature-abc");
  assert.equal(admitted.status, 0, admitted.stderr);
  assert.equal(readFileSync(join(dir, ".gitleaksignore"), "utf8"), `${EVIDENCE_LINE}\n${BUNDLE_LINE}\n`);
});

test("C70-D close commit appending evidence lines to an existing .gitleaksignore (an earlier source entry stays as it was) commits with no active feature", () => {
  const { closeWith } = ignoreFixture("c70d-append", `${SOURCE_LEGACY_LINE}\n`);
  const admitted = closeWith(`${SOURCE_LEGACY_LINE}\n${EVIDENCE_LINE}\n${BUNDLE_LINE}\n`);
  assert.equal(admitted.status, 0, admitted.stderr);
});

// The refusals: every other change of the file stays a product path exactly as before (the prior file: one source entry and one evidence entry).
const IGNORE_PRIOR = `${SOURCE_LEGACY_LINE}\n${ignoreLine("specs/feature-abc/evidence/x.json")}\n`;
for (const [title, postimage] of [
  ["an appended entry naming src/app.js", `${IGNORE_PRIOR}${ignoreLine("src/app.js")}\n`],
  ["an earlier entry rewritten in place", `${ignoreLine("src/legacy.js", 4)}\n${ignoreLine("specs/feature-abc/evidence/x.json")}\n${EVIDENCE_LINE}\n`],
  ["an earlier entry removed", `${SOURCE_LEGACY_LINE}\n${EVIDENCE_LINE}\n`],
  ["an appended comment line", `${IGNORE_PRIOR}# evidence\n`],
]) {
  test(`C70-D close commit is refused when the .gitleaksignore change is ${title}`, () => {
    const { git, closeWith } = ignoreFixture("c70d-refuse", IGNORE_PRIOR);
    const refused = closeWith(postimage);
    assert.notEqual(refused.status, 0, "the commit must be refused");
    assert.match(refused.stderr, IGNORE_REFUSAL);
    assert.equal(git("reset", "-q").status, 0);
  });
}

test("C70-D close commit: the other ways the file can change stay a product path (legacy line, Critic export path, path traversal, no final newline, executable mode, first file with a source entry)", () => {
  const shapes = [
    ["a legacy fingerprint line", IGNORE_PRIOR, `${IGNORE_PRIOR}specs/feature-abc/evidence/x.json:generic-api-key:300\n`, false],
    ["an entry for a Critic export", IGNORE_PRIOR, `${IGNORE_PRIOR}${ignoreLine("specs/feature-abc/evidence/critic/r.json")}\n`, false],
    ["an entry that climbs out of the evidence directory", IGNORE_PRIOR, `${IGNORE_PRIOR}${ignoreLine("specs/feature-abc/evidence/../../../src/app.js")}\n`, false],
    ["an entry for a document outside the evidence", IGNORE_PRIOR, `${IGNORE_PRIOR}${ignoreLine("docs/guide.md")}\n`, false],
    ["no final newline", IGNORE_PRIOR, `${IGNORE_PRIOR}${EVIDENCE_LINE}`, false],
    ["the ignore file becomes executable", IGNORE_PRIOR, `${IGNORE_PRIOR}${EVIDENCE_LINE}\n`, true],
    ["a new file that holds a source entry", null, `${SOURCE_LEGACY_LINE}\n${EVIDENCE_LINE}\n`, false],
  ];
  for (const [title, prior, postimage, executable] of shapes) {
    const { git, closeWith } = ignoreFixture("c70d-shapes", prior);
    const refused = closeWith(postimage, { executable });
    assert.notEqual(refused.status, 0, title);
    assert.match(refused.stderr, IGNORE_REFUSAL, title);
    assert.equal(git("reset", "-q").status, 0);
  }
});

test("C70-D close commit: the commit-time check reads the content Git commits for the listed paths, not the shared index", () => {
  // `git commit -- <paths>` commits the working-tree content of the listed paths through a temporary index; the hook must judge that index.
  const { dir, git, ignorePath, write } = ignoreFixture("c70d-index", IGNORE_PRIOR);
  const legitimate = `${IGNORE_PRIOR}${EVIDENCE_LINE}\n`;
  writeFileSync(ignorePath, `${IGNORE_PRIOR}${ignoreLine("src/app.js")}\n`);
  const lifecycle = write("specs/feature-abc/lifecycle.json", 20);
  assert.equal(git("add", "--", ".gitleaksignore", lifecycle).status, 0);
  writeFileSync(ignorePath, legitimate);
  const message = join(dir, "scratch", "commit-msg", "writer-output.txt");
  mkdirSync(dirname(message), { recursive: true });
  writeFileSync(message, "chore(close): close feature feature-abc\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  const admitted = spawnSync("git", ["commit", "-F", message, "--", ".gitleaksignore", lifecycle], { cwd: dir, encoding: "utf8", timeout: 20_000 });
  assert.equal(admitted.status, 0, admitted.stderr);
  assert.equal(git("show", "HEAD:.gitleaksignore").stdout, legitimate);
});

test("C70-D the exemption is the commit-time append only: neither path rule exempts .gitleaksignore as a whole, and the Edit-time tripwire is not widened", async () => {
  const { isStage0CommitExemptPath, isStage0ExemptPath, stage0Footprint } = await import("../lib/stage0-commit-footprint.mjs");
  for (const rel of [".gitleaksignore", "sub/.gitleaksignore", ".gitleaksignore.pipeline-pending"]) {
    assert.equal(isStage0CommitExemptPath(rel, { allowPlainScratch: true }), false, rel);
    assert.equal(isStage0ExemptPath(rel, { allowPlainScratch: true }), false, rel);
  }
  assert.deepEqual(stage0Footprint([{ path: ".gitleaksignore", lines: 2 }]), { files: 1, lines: 2, touched: [".gitleaksignore"] });
});

test("C70-C close follow-up commit (finish-feature-close-messages.mjs:53): the proofs of the bundle commit with -m and two --trailer flags", () => {
  const { dir, git, write } = closeFormFixture("c70c-followup");
  const paths = [write(`${BUNDLE}/proofs/follow-up.json`, 30), write(`${BUNDLE}/proofs/001-verify.json`, 200), write(`${BUNDLE}/proofs/002-security.json`, 200)];
  assert.equal(git("add", "--", ...paths).status, 0);
  const made = spawnSync("git", ["commit", "-q", "-m", "chore(close): add the evidence follow-up of feature feature-abc", "--trailer", "AI-Assisted: true", "--trailer", "Dispatch: stage-0 (elephant)", "--", ...paths], { cwd: dir, encoding: "utf8", timeout: 20_000 });
  assert.equal(made.status, 0, made.stderr);
});

test("C70-C push-proof addendum (audit-proof-followup.mjs:47-50): new proof files in an existing bundle commit under the writer message file", () => {
  const { write, commitByWriterFile } = closeFormFixture("c70c-addendum");
  const paths = [write(`${BUNDLE}/proofs/003-push.json`, 80), write(`${BUNDLE}/proofs/004-verify-final.json`, 300), write(`${BUNDLE}/proofs/follow-up-002.json`, 30)];
  const admitted = commitByWriterFile(paths, "chore(pipeline): commit the audit-proof-followup output");
  assert.equal(admitted.status, 0, admitted.stderr);
});

test("C70-C materialize-architecture commit (pipeline-state.mjs:677 withWriterCommitCapability): architecture/, accepted ADR records and the compiled decisions commit under the writer message file", () => {
  const { write, commitByWriterFile } = closeFormFixture("c70c-materialize");
  const paths = ["architecture/fitness-model.json", "architecture/baseline.json", "architecture/boundary-policy.json", "architecture/map/index.md", "architecture/map/inventory.json", "architecture/map/application.md"].map((rel) => write(rel, 150, "arch"));
  paths.push(write("docs/adr/0001-record.md", 60), write("project/architecture-decisions.compiled.json", 120));
  const admitted = commitByWriterFile(paths, "chore(pipeline): commit the materialize-architecture output");
  assert.equal(admitted.status, 0, admitted.stderr);
});

// The one distinct trailer of all four forms is `Dispatch: stage-0 (elephant)`; one product file beside a form is still counted (100 lines > 60).
test("C70-C negative: each form's file set plus one 100-line product file is refused with GIT-03-STAGE0-EXCEEDS-BOUND", () => {
  for (const [name, subject, build] of [
    ["close", "chore(close): close feature feature-abc", (write) => [...bundleFiles(write), write("specs/feature-abc/lifecycle.json", 20)]],
    ["followup", "chore(close): add the evidence follow-up of feature feature-abc", (write) => [write(`${BUNDLE}/proofs/follow-up.json`, 30)]],
    ["addendum", "chore(pipeline): commit the audit-proof-followup output", (write) => [write(`${BUNDLE}/proofs/003-push.json`, 80)]],
    ["materialize", "chore(pipeline): commit the materialize-architecture output", (write) => [write("architecture/fitness-model.json", 150), write("docs/adr/0001-record.md", 60)]],
  ]) {
    const { git, write, commitByWriterFile } = closeFormFixture(`c70c-neg-${name}`);
    const refused = commitByWriterFile([...build(write), REFUSED_PRODUCT(write)], subject);
    assert.notEqual(refused.status, 0, name);
    assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/, name);
    assert.equal(git("reset", "-q").status, 0);
  }
});

// C68 D12 (R1, AC-239, PO tile 2026-11-27): the fixed path set a fresh greenfield onboarding writes is exempt at commit time, read from one module.
// The set is spelled out here independently of the code under test (the criterion names the files, not the module).
const ONBOARDING_ONLY_SET = ["pipeline.user.yaml", "project/consumer-verify.mjs", "project/critical-human-proof.json", "README.md", "backlog/README.md", "VERSION", "third-party-licenses.json"];

test("stage-0 commit: the whole onboarding scaffold (source, verify adapter, proof policy, README, backlog README, VERSION, licenses) commits under a stage-0 trailer, a product file over the bound still does not", () => {
  const { dir, git, commitStage0 } = stage0Fixture("stage0-onboarding-set", { activeFeature: false });
  for (const rel of ONBOARDING_ONLY_SET) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), `${Array.from({ length: 80 }, (_, i) => `generated ${rel} ${i}`).join("\n")}\n`);
  }
  writeScaffoldSet(dir);
  const admitted = commitStage0([...SCAFFOLD_SET, ...ONBOARDING_ONLY_SET]);
  assert.equal(admitted.status, 0, admitted.stderr);
  writeFileSync(join(dir, "big.js"), `${Array.from({ length: 61 }, (_, i) => `export const v${i} = ${i};`).join("\n")}\n`);
  const refused = commitStage0(["big.js"]);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
  assert.equal(git("reset", "-q").status, 0);
});

test("stage-0 commit: the onboarding exemption is exactly the set the onboarding writes, from one source (nothing nested, nothing renamed)", async () => {
  const { isStage0CommitExemptPath, isStage0ExemptPath } = await import("../lib/stage0-commit-footprint.mjs");
  const scaffold = await import("../lib/onboarding-scaffold-paths.mjs");
  const { SOURCE } = await import("../lib/project-onboarding-v3-core.mjs");
  const { CONSUMER_VERIFY_ADAPTER_PATH } = await import("../lib/consumer-verify.mjs");
  const { CRITICAL_HUMAN_PROOF_POLICY_PATH } = await import("../lib/critical-human-proof-policy.mjs");
  // The single source agrees with the modules that own the generated bytes (a drift in either shows here).
  assert.equal(scaffold.ONBOARDING_SOURCE_PATH, SOURCE);
  assert.equal(scaffold.ONBOARDING_VERIFY_ADAPTER_PATH, CONSUMER_VERIFY_ADAPTER_PATH);
  assert.equal(scaffold.ONBOARDING_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_PATH);
  const listed = scaffold.onboardingScaffoldPaths();
  for (const rel of ONBOARDING_ONLY_SET) assert.ok(listed.includes(rel), rel);
  for (const rel of listed) assert.equal(isStage0CommitExemptPath(rel), true, rel);
  for (const rel of ["packages/a/README.md", "src/VERSION", "backlog/README.md.bak", "project/other.mjs", "project/consumer-verify.mjs.bak", "pipeline.user.yaml.bak", "sub/third-party-licenses.json", "backlog/notes.md"]) {
    assert.equal(isStage0CommitExemptPath(rel), false, rel);
  }
  // Neither the shared rule (the Edit-time tripwire) nor the returned list leaks: the set is a fixed, frozen list of repository-relative paths.
  for (const rel of ONBOARDING_ONLY_SET) assert.equal(isStage0ExemptPath(rel, { allowPlainScratch: true }), false, rel);
  assert.throws(() => { scaffold.onboardingScaffoldPaths().push("x"); }, TypeError);
});

// C68B (AC-239): the first scaffold commit of a greenfield project also carries what the runtime initialization writes for the chosen runner. Found by the
// Full Verify of candidate 68: a Codex project's `.codex/config.toml` and five `.codex/agents/*.toml` files were counted (GIT-03-STAGE0-EXCEEDS-BOUND, 6 files).
// The sets are spelled out here independently of the code under test (the criterion names the files, not the module). Each runner's set is the
// `git ls-files --cached --others --exclude-standard` listing of a fresh onboarding root of that runner (project-onboarding-e2e.test.mjs, bootstrap
// snapshot: 19 paths for Claude and Antigravity, 25 for Codex), widened by `CLAUDE.md`, `GEMINI.md` and `architecture/baseline.json` through SCAFFOLD_SET
// (a superset on purpose: those are exempt governance files other flows write) and without `docs/adr/templates/adr-template.md` (under `docs/`, exempt by prefix).
const CLAUDE_RUNTIME_SET = [".claude/settings.json", ".claude/pipeline.json", ".claude/pipeline.yaml", "project/pipeline.json", "project/pipeline.yaml"];
const CODEX_RUNTIME_SET = [".codex/config.toml", ".codex/agents/implementor.toml", ".codex/agents/critic.toml", ".codex/agents/critic-high-risk.toml", ".codex/agents/browser-verifier.toml", ".codex/agents/consult-advisor.toml"];
const RUNNER_SCAFFOLD_SETS = {
  claude: [...SCAFFOLD_SET, ...ONBOARDING_ONLY_SET, "docs/adr/README.txt", ...CLAUDE_RUNTIME_SET],
  codex: [...SCAFFOLD_SET, ...ONBOARDING_ONLY_SET, "docs/adr/README.txt", ...CLAUDE_RUNTIME_SET, ...CODEX_RUNTIME_SET],
  antigravity: [...SCAFFOLD_SET, ...ONBOARDING_ONLY_SET, "docs/adr/README.txt", ...CLAUDE_RUNTIME_SET],
};

for (const [runner, set] of Object.entries(RUNNER_SCAFFOLD_SETS)) {
  test(`stage-0 commit: the whole ${runner} onboarding scaffold commits under a stage-0 trailer, one product file beside it is still counted`, () => {
    const { dir, git, commitStage0 } = stage0Fixture(`stage0-runner-${runner}`, { activeFeature: false });
    for (const rel of set) {
      mkdirSync(join(dir, rel, ".."), { recursive: true });
      const lines = Array.from({ length: 30 }, (_, i) => `generated ${rel} ${i}`);
      // A staged .json file must parse (the commit-msg hook reads settings JSON), so a JSON target carries one JSON value on 30 lines.
      writeFileSync(join(dir, rel), rel.endsWith(".json") ? `${JSON.stringify({ generated: lines }, null, 1)}\n` : `${lines.join("\n")}\n`);
    }
    const admitted = commitStage0(set);
    assert.equal(admitted.status, 0, admitted.stderr);
    for (const name of ["a.js", "b.js", "c.js", "d.js"]) writeFileSync(join(dir, name), "export const v = 1;\n");
    const refused = commitStage0(["a.js", "b.js", "c.js", "d.js"]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /GIT-03-STAGE0-EXCEEDS-BOUND/);
    assert.match(refused.stderr, /4 non-exempt file\(s\)/);
    assert.equal(git("reset", "-q").status, 0);
  });
}

test("stage-0 commit: every path the runtime projection owns is exempt at commit time, exactly, and the Edit-time rule is not widened", async () => {
  const { isStage0CommitExemptPath, isStage0ExemptPath } = await import("../lib/stage0-commit-footprint.mjs");
  const { loadRuntimeProjectionV3OwnedKeys } = await import("../lib/runtime-projection-v3.mjs");
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  const owned = [...manifest.targets, ...manifest.neutralAuthorityMirrors].map((target) => target.path).sort();
  assert.deepEqual(owned, [...CLAUDE_RUNTIME_SET, ...CODEX_RUNTIME_SET].sort(), "the manifest owns exactly the paths this suite spells out (a new target needs a new exemption decision)");
  for (const rel of owned) assert.equal(isStage0CommitExemptPath(rel, { allowPlainScratch: true }), true, rel);
  // The other direction: the module the commit-time check reads lists exactly the `.codex/` manifest targets (a stale entry would exempt a file nothing writes).
  const scaffold = await import("../lib/onboarding-scaffold-paths.mjs");
  assert.deepEqual([...scaffold.onboardingRuntimeScaffoldPaths()].sort(), owned.filter((rel) => rel.startsWith(".codex/")));
  assert.deepEqual([...scaffold.onboardingRuntimeScaffoldPaths()].sort(), [...CODEX_RUNTIME_SET].sort());
  assert.equal(Object.isFrozen(scaffold.onboardingRuntimeScaffoldPaths()), true);
  assert.throws(() => { scaffold.onboardingRuntimeScaffoldPaths().push("x"); }, TypeError);
  for (const rel of CODEX_RUNTIME_SET) assert.equal(isStage0ExemptPath(rel, { allowPlainScratch: true }), false, `${rel}: the Edit-time tripwire rule is not widened`);
  // Exact files, never a prefix: a sibling, a nested copy or a lookalike under the same directory is product.
  for (const rel of [".codex/agents/extra.toml", ".codex/agents/implementor.toml.bak", ".codex/hooks.json", ".codex/agents/sub/x.toml", "sub/.codex/config.toml", ".codex/config.toml.bak", ".codexx/config.toml", "codex/config.toml"]) {
    assert.equal(isStage0CommitExemptPath(rel), false, rel);
  }
});

test("upgrade and removal refuse a modified managed hook", () => {
  const { dir } = freshRepo("modified");
  const installed = install(dir);
  writeFileSync(installed.hookPath, "#!/bin/sh\necho modified\n");
  const upgrade = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(upgrade.status, "refused-modified-or-unreadable-managed-install");
  const removal = applyRemoval({ rootDir: dir });
  assert.equal(removal.status, "refused-modified-or-unreadable-managed-install");
  assert.equal(existsSync(installed.hookPath), true);
  assert.equal(existsSync(installed.implPath), true);
});

test("upgrade and removal refuse a modified managed implementation", () => {
  const { dir } = freshRepo("modified-impl");
  const installed = install(dir);
  writeFileSync(installed.implPath, "throw new Error('changed');\n");
  assert.equal(
    applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status,
    "refused-modified-or-unreadable-managed-install",
  );
  assert.equal(applyRemoval({ rootDir: dir }).status, "refused-modified-or-unreadable-managed-install");
  assert.equal(existsSync(installed.hookPath), true);
  assert.equal(existsSync(installed.implPath), true);
});

test("generated hook fails closed when Git's message file is unreadable", () => {
  const { dir } = freshRepo("unreadable-message");
  const installed = install(dir);
  const result = spawnSync(installed.hookPath, [join(dir, "missing-message.txt")], { cwd: dir, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not be read/);
});

test("generated hook fails closed when its install-bound policy module is unavailable", () => {
  const { dir, git } = freshRepo("missing-policy");
  const fixturePlugin = join(dir, '.git', 'missing-policy-plugin');
  cpSync(join(PLUGIN_LIB_DIR, '..'), fixturePlugin, {recursive:true});
  const absentLibDir = join(fixturePlugin, 'lib');
  rmSync(join(absentLibDir, 'commit-message-policy.mjs'));
  const installed = applyInstall({ rootDir: dir, pluginLibDir: absentLibDir });
  assert.equal(installed.status, "installed");
  const marker = JSON.parse(readFileSync(installed.markerPath, "utf8"));
  assert.equal(existsSync(join(marker.pluginLibDir, "commit-message-policy.mjs")), false, "the installed snapshot preserves the missing policy module");
  const result = commitWithMessage(dir, git, "feat: cannot be evaluated\n");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /policy could not be loaded|faulted before producing a verdict/);
});

test("decline marker has the same reversible, non-overwriting contract as the other hook installers", () => {
  const { dir } = freshRepo("decline");
  assert.equal(planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "ready");
  const declined = applyDecline({ rootDir: dir });
  assert.equal(declined.status, "declined");
  assert.match(declined.declinedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "declined");
  const marker = JSON.parse(readFileSync(join(dir, ".git", "agent-pipeline", "commit-msg-hook", "decline-marker.json"), "utf8"));
  assert.equal(marker.schema, DECLINE_MARKER_SCHEMA);
  assert.deepEqual(Object.keys(marker).sort(), ["declinedAt", "schema"]);
  assert.equal(planDecline({ rootDir: dir }).status, "ready");
  const installed = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(installed.status, "installed", "a decline must not make installation permanently impossible");
  assert.equal(planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "ready-to-upgrade");
});


test("installed hook permits first permissions settings but rejects new hook authority", () => {
  const {dir,git}=freshRepo("first-permissions-settings");
  install(dir);mkdirSync(join(dir,".claude"),{recursive:true});
  const settings=join(dir,".claude","settings.local.json");
  writeFileSync(settings,JSON.stringify({permissions:{allow:["Bash(node --version)"]}}));
  assert.equal(git("add","--force",".claude/settings.local.json").status,0);
  const initial=git("commit","-m","chore: first permissions\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(initial.status,0,initial.stderr);
  writeFileSync(settings,JSON.stringify({hooks:{PreToolUse:[]},permissions:{allow:[]}}));
  assert.equal(git("add","--force",".claude/settings.local.json").status,0);
  const changed=git("commit","-m","chore: changed hook authority\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.notEqual(changed.status,0);
  assert.match(changed.stderr,/PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN/u);
});

test("installed hook compares settings hooks against Git base and exact staged deletions", () => {
  const {dir,git}=freshRepo("base-hook-projection");mkdirSync(join(dir,".claude"),{recursive:true});
  const settings=join(dir,".claude","settings.json");
  const baseline={hooks:{PreToolUse:[{matcher:"Write",hooks:[{type:"command",command:"node guard.mjs"}]}]},permissions:{allow:[]}};
  writeFileSync(settings,JSON.stringify(baseline));assert.equal(git("add",".claude/settings.json").status,0);
  assert.equal(git("commit","-m","chore: fixture base").status,0);
  install(dir);
  writeFileSync(settings,JSON.stringify({permissions:{allow:[]}}));assert.equal(git("add",".claude/settings.json").status,0);
  // Restore the worktree after staging; the hook must still reject the index removal.
  writeFileSync(settings,JSON.stringify(baseline));
  const removed=git("commit","-m","chore: removed hooks\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.notEqual(removed.status,0);assert.match(removed.stderr,/PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN/u);
  assert.equal(git("reset","-q","HEAD","--",".claude/settings.json").status,0);
  assert.equal(git("rm","--cached",".claude/settings.json").status,0);
  const deleted=git("commit","-m","chore: deleted settings\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.notEqual(deleted.status,0);assert.match(deleted.stderr,/PIPELINE-HOOKS-SETTINGS-CHANGE-FORBIDDEN/u);
  assert.equal(git("reset","-q","HEAD","--",".claude/settings.json").status,0);
  writeFileSync(settings,JSON.stringify({...baseline,permissions:{allow:["Read"]}}));
  assert.equal(git("add",".claude/settings.json").status,0);
  const ordinary=git("commit","-m","chore: permissions update\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n");
  assert.equal(ordinary.status,0,ordinary.stderr);
});

// A-S2b (HOOKREFRESH, PO decision M): the --install CLI must report the refusal code the install
// path actually threw, as one JSON object with exit 1 -- not die with an uncaught exception and no
// JSON. The CLI offers no dependency seam of its own, so the throwing dependency is injected from
// outside with a Node module-customization hook: the child resolves
// `lib/hardened-private-directory.mjs` to a stub whose `ensureHardenedPrivateDirectory` throws an
// error carrying the typed code PB-WINDOWS-ASSURANCE (the real helper throws exactly that code on win32).
test("--install CLI: a typed refusal thrown by the install path is reported as its own code (PB-WINDOWS-ASSURANCE), exit 1", () => {
  const workDir = mkdtempSync(join(tmpdir(), "commit-msg-typed-refusal-"));
  try {
    const repoDir = join(workDir, "repo");
    mkdirSync(repoDir);
    const init = spawnSync("git", ["init", "-q"], { cwd: repoDir, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const stubSource = 'export function ensureHardenedPrivateDirectory() { throw Object.assign(new Error("fixture: private-state assurance refused"), { code: "PB-WINDOWS-ASSURANCE" }); }';
    const hooksSource = [
      `const STUB_URL = ${JSON.stringify(`data:text/javascript,${encodeURIComponent(stubSource)}`)};`,
      "export async function resolve(specifier, context, nextResolve) {",
      "  const resolved = await nextResolve(specifier, context);",
      '  return resolved.url.endsWith("/lib/hardened-private-directory.mjs") ? { url: STUB_URL, shortCircuit: true } : resolved;',
      "}",
    ].join("\n");
    const preloadPath = join(workDir, "inject-typed-refusal.mjs");
    writeFileSync(preloadPath, [
      'import { register } from "node:module";',
      `register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hooksSource)}`)});`,
    ].join("\n"), "utf8");
    // TR-J-T3: deliberately the LIVE installer. The injected stub throws inside ensureHardenedPrivateDirectory, which
    // runs before publishGitHookRuntimeSnapshot, and a fresh repository has no marker to inspect, so this case never
    // inventories the live tree and its assertion is about the CLI's typed-refusal JSON, not about a lib path.
    const installer = fileURLToPath(new URL("./commit-msg-hook-install.mjs", import.meta.url));
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(preloadPath).href, installer, "--install"], {
      cwd: repoDir,
      encoding: "utf8",
      timeout: 60000,
    });
    let payload;
    try {
      payload = JSON.parse(result.stdout);
    } catch {
      assert.fail(`stdout must be one JSON object; got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
    }
    assert.equal(payload.status, "refused");
    assert.equal(payload.code, "PB-WINDOWS-ASSURANCE");
    assert.equal(result.status, 1, `exit code (stderr: ${result.stderr})`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

if (completionCases.length !== 54) throw new Error("case completion count drift: expected 54, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
