#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * An agent must not be able to weaken the gate that authorizes its own actions.
 *
 * The question this answers was asked directly: what stops an agent writing
 * `gates.push_approval: "chat"` into pipeline.user.yaml and pushing on its own
 * authority? Measured answer at the time: nothing. guard-testpath, guard-devplan and
 * guard-lifecycle-ready all returned 0 for that Edit, and the file was edited during
 * the very session that asked. A prior review had recorded the path as protected
 * because `human-guard-override.mjs` lists it in a function named `protectedPath()`
 * — which classifies what an override may touch and gates nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
function enrollFixtureGovernance(root) {
  const initialized = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  if (initialized.status !== 0) throw new Error("fixture git init failed: " + initialized.stderr);
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const inactive = controller.observe({ rootDir: root });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement) throw new Error("fixture scope was not initially inactive");
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "disposable-hook-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || !active.requiresEnforcement) throw new Error("fixture enrollment did not activate enforcement");
}

import { GATE_STRENGTH_PATHS, LIVE_PLUGIN_RULE, gateStrengthRuleFor, insideLivePlugin, livePluginRoots } from "./guard-gate-strength.mjs";
import { GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS } from "./guard-lifecycle-ready.mjs";
import { GUARDS, TOOLS, guardIdsReaching, guardsForTool } from "./pretool-guard-table.mjs";
import { installGuardMaintenanceWindow, prepareGuardMaintenanceWindowRequest } from "../lib/guard-maintenance-window.mjs";
import {
  applyOnboardingIntakeCapture,
  applyOnboardingIntakeConsent,
  applyOnboardingIntakeDesignQuestions,
  applyOnboardingIntakeGenerate,
  planOnboardingIntakeGenerate,
} from "../lib/onboarding-continuity.mjs";
import { createPoApprovalIntent, PO_APPROVAL_PROOF_SCHEMA } from "../lib/po-approval-proof.mjs";
import {
  HGO_SIGNATURE_REASON,
  authorizeHumanGuardOverrideBySignature,
  planHumanGuardOverride,
  prepareHumanGuardOverrideAuthorization,
  recordHumanGuardDenial,
} from "../lib/human-guard-override.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const GUARD = join(HOOKS, "guard-gate-strength.mjs");
const PLUGIN_ROOT = join(HOOKS, "..");
const OVERRIDE_SCRIPT = join(PLUGIN_ROOT, "scripts", "guard-human-override.mjs");
const roots = [];

function governed() {
  const base = mkdtempSync(join(tmpdir(), "gate-strength-"));
  roots.push(base);
  mkdirSync(join(base, "project"), { recursive: true });
  writeFileSync(join(base, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n');
  writeFileSync(join(base, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(base, "project", "guard-config.json"), '{"protectedTestPaths":[]}\n');
  writeFileSync(join(base, "project", "critical-human-proof.json"), '{"schema":"pipeline.critical-human-proof-policy.v1","requiredKinds":["push"]}\n');
  writeFileSync(join(base, "README.md"), "# fixture\n");
  enrollFixtureGovernance(base);
  return base;
}
function ask(root, filePath, extraEnv = {}) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, ...extraEnv };
  for (const [key, value] of Object.entries(extraEnv)) if (value === undefined) delete env[key];
  const result = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: filePath }, cwd: root }),
    encoding: "utf8",
    cwd: root,
    env,
  });
  return { blocked: result.status !== 0, stderr: result.stderr ?? "" };
}

let passed = 0;
let failed = 0;
function check(name, callback) {
  try { callback(); console.log(`PASS ${name}`); passed += 1; }
  catch (error) { console.error(`FAIL ${name}: ${error.message}`); failed += 1; }
}

try {
  check("GST01 every gate-strength path is refused, by absolute and relative form", () => {
    const root = governed();
    for (const rule of GATE_STRENGTH_PATHS) {
      if (rule.path.startsWith(".claude/")) continue; // not present in this fixture
      for (const form of [join(root, rule.path), rule.path]) {
        const { blocked, stderr } = ask(root, form);
        assert.equal(blocked, true, `${rule.id} not refused for ${form}`);
        assert.match(stderr, new RegExp(rule.id, "u"));
      }
    }
  });

  check("GST02 the refusal names the audited ceremony, never a hand-editing route, and offers no in-session activation of its own", () => {
    // Inverted 2026-08-08 (LIFTRULES-2, ADR-0059's companion instruction to Decision 6):
    // this used to pin the exact stale text -- "the PO edits this file directly, outside
    // an agent session" -- as the DESIRED escape hatch. It is now the forbidden one: every
    // rule this guard denies is reachable through an audited ceremony (HGO for GS-1..GS-5/
    // GS-7, GMW for GS-6) or is genuinely unliftable and says so, never a human hand-edit
    // named as the route. What this check still guards, unchanged: no PIPELINE_GUARD_OVERRIDE-
    // style in-session bypass exists for weakening one's own gate.
    const root = governed();
    const { stderr } = ask(root, "pipeline.user.yaml");
    assert.doesNotMatch(stderr, /the PO edits this file directly,? outside an agent session/u,
      "a hand-edit must never be advertised as the route");
    assert.doesNotMatch(stderr, /PO may still edit/u, "a hand-edit must never be advertised as the route");
    assert.match(stderr, /human-authorized override.*audited edit/su, "the audited HGO ceremony must be named");
    assert.doesNotMatch(stderr, /PIPELINE_GUARD_OVERRIDE|OVERRIDE </u,
      "an in-session override for weakening one's own gate is the same hole with an extra step");
  });

  check("GST03 ordinary files are untouched", () => {
    const root = governed();
    for (const path of ["README.md", "docs/state.md", "plugins/pipeline-core/lib/manifest.mjs", "project/pipeline-state.json"]) {
      assert.equal(ask(root, path).blocked, false, `${path} must not be refused`);
    }
  });

  check("GST04 a path escaping the repository is not claimed by this guard", () => {
    const root = governed();
    assert.equal(ask(root, "/etc/pipeline.user.yaml").blocked, false);
    assert.equal(ask(root, "../pipeline.user.yaml").blocked, false);
  });

  check("GST05 a directory with no pipeline marker at all is left alone", () => {
    // The marker set is the file NAMES themselves, so a repository that carries any of
    // them is governed for this purpose even if their contents are unrelated. That is
    // deliberate and conservative: over-protecting a file called pipeline.user.yaml
    // costs a stranger nothing, under-protecting it costs the gate everything.
    const base = mkdtempSync(join(tmpdir(), "gate-strength-plain-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated project\n");
    assert.equal(ask(base, "project/pipeline.yaml").blocked, false);
    assert.equal(ask(base, "pipeline.user.yaml").blocked, false);
  });

  check("GST06 the rule resolver is case-insensitive and separator-agnostic", () => {
    const root = governed();
    assert.ok(gateStrengthRuleFor("PROJECT/Guard-Config.JSON", root));
    assert.ok(gateStrengthRuleFor(join(root, "project", "pipeline.yaml"), root));
    assert.equal(gateStrengthRuleFor("project/pipeline-state.json", root), null);
  });

  check("GST07 the guard is actually wired into PreToolUse for every write tool", () => {
    // A guard that is correct and unwired protects nothing. This is the half that the
    // prior review assumed and that did not exist. Asserted per tool name rather than
    // against an exact matcher string, so adding a newly discovered write tool is a
    // one-line wiring change and not a test rewrite -- NotebookEdit was added on
    // 2026-08-06 after it was found to be covered by no matcher at all.
    // S3 (ADR-0127 Decision 2): hooks.json registers one dispatcher per tool family, so what a tool reaches is the family matcher PLUS the
    // table (`guardIdsReaching`): exactly one registration of the guard per write tool, the same count the per-guard wiring was held to.
    const hooks = JSON.parse(readFileSync(join(HOOKS, "hooks.json"), "utf8"));
    const entries = hooks.hooks?.PreToolUse ?? [];
    for (const tool of ["Edit", "Write", "NotebookEdit"]) {
      const count = guardIdsReaching(entries, tool).filter((id) => id === "gate-strength").length;
      assert.equal(count, 1, `${tool} reaches the gate-strength guard ${count} times, expected exactly one`);
      assert.equal(guardsForTool(tool).filter((id) => id === "gate-strength").length, 1, `the table lists the guard once for ${tool}`);
    }
    // RED proof: a manifest whose family matcher omits NotebookEdit, and a table that lists the guard twice, fail the same count.
    const dispatcher = (matcher) => [{ matcher, hooks: [{ command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/pretool-dispatch.mjs" --runner claude' }] }];
    assert.equal(guardIdsReaching(dispatcher("Edit|Write"), "NotebookEdit").filter((id) => id === "gate-strength").length, 0);
    assert.equal(guardIdsReaching(dispatcher("Edit|Write|NotebookEdit"), "Edit", { GUARDS, TOOLS: { Edit: ["gate-strength", "gate-strength"] } })
      .filter((id) => id === "gate-strength").length, 2);
  });

  check("GST08 this repository's own gate is not currently weakened", () => {
    // Reads the live source of truth: if a `chat` mode were ever committed here it
    // would be a finding, not a configuration choice.
    const repoRoot = join(HOOKS, "..", "..", "..");
    const source = readFileSync(join(repoRoot, "pipeline.user.yaml"), "utf8");
    const line = source.split("\n").map((entry) => entry.trim()).find((entry) => entry.startsWith("push_approval:"));
    assert.equal(line, 'push_approval: "signature"', `gate strength reads ${line}`);
  });

  check("GST09 the guard code that is enforcing right now is not agent-writable (GS-6)", () => {
    // hooks.json is read once at session start, so rewiring it only bites next session. A guard
    // SCRIPT is re-read per invocation, so `process.exit(0)` written into the installed
    // guard-push.mjs disarms the push gate immediately, in the same session. Measured before
    // this rule existed: nothing in the guard family claimed that write.
    const base = mkdtempSync(join(tmpdir(), "gate-strength-live-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated, ungoverned\n");
    for (const target of ["hooks/guard-push.mjs", "hooks/hooks.json", "lib/manifest.mjs", "skills/pipeline-start/SKILL.md"]) {
      const { blocked, stderr } = ask(base, join(PLUGIN_ROOT, target));
      assert.equal(blocked, true, `${target} inside the live plugin must be refused`);
      assert.match(stderr, /GS-6/u);
    }
  });

  check("GST10 GS-6 does not depend on the project being governed", () => {
    // The plugin root is Pipeline code wherever it sits; an ungoverned cwd must not excuse it.
    const base = mkdtempSync(join(tmpdir(), "gate-strength-live2-"));
    roots.push(base);
    assert.equal(ask(base, join(PLUGIN_ROOT, "hooks", "guard-git.mjs")).blocked, true);
  });

  check("GST39 inactive repository still blocks an installed live plugin edit and admits an ordinary file", () => {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-inactive-live-"));
    roots.push(base);
    const initialized = spawnSync("git", ["init", "-q"], { cwd: base, encoding: "utf8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    const scope = createGovernanceScopeController({ hostStateRoot: join(base, ".git", "fixture-hoststate") });
    const observed = scope.observe({ rootDir: base });
    assert.equal(observed.state, "inactive");
    assert.equal(observed.requiresEnforcement, false);
    const live = ask(base, join(PLUGIN_ROOT, "hooks", "guard-git.mjs"));
    assert.equal(live.blocked, true, "inactive enrollment must not stand down installed live plugin protection");
    assert.match(live.stderr, /Rule ID: GS-6\b/u);
    const ordinaryPath = join(base, "ordinary.txt");
    writeFileSync(ordinaryPath, "ordinary fixture\n");
    assert.equal(ask(base, ordinaryPath).blocked, false, "ordinary files stay admitted in an inactive repository");
  });

  check("GST40 a legacy marker alone does not enroll an inactive repository for ordinary path-table rules", () => {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-marker-only-inactive-"));
    roots.push(base);
    const initialized = spawnSync("git", ["init", "-q"], { cwd: base, encoding: "utf8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    writeFileSync(join(base, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\n');
    mkdirSync(join(base, "project"), { recursive: true });
    writeFileSync(join(base, "project", "critical-human-proof.json"), "{}\n");
    const scope = createGovernanceScopeController({ hostStateRoot: join(base, ".git", "fixture-hoststate") });
    const observed = scope.observe({ rootDir: base });
    assert.equal(observed.state, "inactive");
    assert.equal(observed.requiresEnforcement, false);
    assert.equal(ask(base, "project/critical-human-proof.json").blocked, false,
      "the ordinary path rule must stand down despite the legacy pipeline.user.yaml marker");
  });

  check("GST11 an over-broad CLAUDE_PLUGIN_ROOT cannot turn this into a blanket refusal", () => {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-broad-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated\n");
    // A declared root with no hooks/ and no .claude-plugin/plugin.json is not this plugin.
    for (const declared of [base, "/", tmpdir()]) {
      assert.equal(ask(base, join(base, "README.md"), { CLAUDE_PLUGIN_ROOT: declared }).blocked, false,
        `CLAUDE_PLUGIN_ROOT=${declared} must not claim ordinary files`);
    }
  });

  check("GST12 a source checkout stays writable when it is not the enforcing copy", () => {
    // In development the installed plugin enforces and the repository copy is ordinary product
    // source under Verify, Critic and the PO gate. Asserted on the boundary function directly,
    // because in this test process the live root IS the repository copy.
    const installed = join(tmpdir(), "installed-plugin-root", "pipeline-core");
    assert.equal(insideLivePlugin(join(installed, "hooks", "guard-push.mjs"), [installed]), true);
    assert.equal(insideLivePlugin(join(PLUGIN_ROOT, "hooks", "guard-push.mjs"), [installed]), false);
    // A sibling whose name merely shares a prefix is outside, not inside.
    assert.equal(insideLivePlugin(`${installed}-evil/hooks/guard-push.mjs`, [installed]), false);
    assert.equal(insideLivePlugin(installed, [installed]), false, "the root itself is not a file in it");
  });

  // ---- the shell lane -------------------------------------------------------------
  // GS-1..GS-6 refuse an Edit or a Write. A shell command is neither, and this guard is
  // wired into exactly one PreToolUse entry (GST07) whose matcher names only write tools.
  // Measured 2026-08-06: `touch project/guard-config.json` was admitted with nothing
  // claiming it, so the Edit refusal could be stepped around with `node -e`. Enforcement
  // for the shell lives in guard-lifecycle-ready.mjs, which is already Bash-wired and
  // already owns the read-only classifier; these checks assert it from the outside.
  const LIFECYCLE_GUARD = join(HOOKS, "guard-lifecycle-ready.mjs");
  function shell(root, command) {
    const result = spawnSync(process.execPath, [LIFECYCLE_GUARD, "--runner", "claude"], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: root }),
      encoding: "utf8",
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    return { blocked: result.status !== 0, stderr: result.stderr ?? "" };
  }

  check("GST13 a shell command that writes a gate-strength file is refused", () => {
    const root = governed();
    const commands = [
      "touch project/guard-config.json",
      "cp /tmp/evil.yaml pipeline.user.yaml",
      "mv /tmp/evil.yaml project/pipeline.yaml",
      "git checkout -- project/guard-config.json",
      // The token-blind case: the path sits inside a quoted script argument.
      `node -e 'require("fs").writeFileSync("pipeline.user.yaml", "gates:\\n  push_approval: chat\\n")'`,
    ];
    for (const command of commands) {
      const { blocked, stderr } = shell(root, command);
      assert.equal(blocked, true, `admitted: ${command}`);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, `wrong refusal for: ${command}`);
    }
  });

  check("GST14 the cat-shaped reads (cat, sha256sum, git diff, rg, head) of a gate-strength file are never claimed by this rule -- GST34 covers the script-identity exemption shape", () => {
    // A guard that stops `cat pipeline.user.yaml` would make the repository unworkable.
    // Asserted as "not refused BY THIS RULE" rather than "admitted", because a governed
    // fixture with no ready bootstrap has its own separate reasons to refuse.
    const root = governed();
    for (const command of [
      "cat pipeline.user.yaml",
      "sha256sum project/guard-config.json",
      "git diff project/pipeline.yaml",
      "rg push_approval pipeline.user.yaml",
      "head -n 5 project/critical-human-proof.json",
    ]) {
      assert.doesNotMatch(shell(root, command).stderr, /GUARD-GATE-STRENGTH-SHELL/u,
        `read-only command claimed by the gate-strength rule: ${command}`);
    }
  });

  check("GST15 the shell lane itself offers no in-session override, and names the real route (the Edit/Write tool) instead of a hand-edit", () => {
    // Inverted 2026-08-08 (LIFTRULES-2): previously pinned the exact stale phrase "outside
    // an agent session" as desired text (it matched both the removed hand-editing hint AND
    // this check's own intended meaning by coincidence). What this check actually guards,
    // unchanged: the shell lane itself never offers an in-session override, audited or not.
    // What is new: the refusal now names the ACTUAL route -- use the Edit/Write tool, whose
    // guard-gate-strength.mjs write lane does carry the audited ceremony -- rather than a
    // human hand-edit.
    const root = governed();
    const { stderr } = shell(root, "touch pipeline.user.yaml");
    assert.match(stderr, /deliberately no in-session override for this shell-lane refusal/u);
    assert.doesNotMatch(stderr, /the PO edits it outside an agent session/u);
    assert.doesNotMatch(stderr, /PO\b[\s\S]{0,40}\bedits?\b[\s\S]{0,100}\boutside\b[\s\S]{0,40}\bsession\b/iu);
    assert.doesNotMatch(stderr, /PIPELINE_GUARD_OVERRIDE/u);
    assert.match(stderr, /use the Edit or Write tool instead/u, "must name the route that actually exists");
  });

  check("GST15b (C72 W1-E2, B7 message part; AC-264 closest existing criterion) the refusal for architecture/boundary-policy.json names the sanctioned override route next to the Edit/Write hint, and another gate-strength file keeps its text", () => {
    const root = governed();
    const { stderr } = shell(root, "touch architecture/boundary-policy.json");
    assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    assert.match(stderr, /use the Edit or Write tool instead/u, "the Edit/Write hint stays");
    assert.match(stderr, /guard-human-override\.mjs plan --repo [^\n]*--request-sha256/u, "the sanctioned override route is named for the boundary policy");
    assert.match(stderr, /deliberately no in-session override for this shell-lane refusal/u, "the shell lane itself still offers none");
    assert.doesNotMatch(shell(root, "touch pipeline.user.yaml").stderr, /guard-human-override\.mjs plan/u, "only the boundary-policy refusal carries the route line");
  });

  check("GST16 an unrelated command in the same repository is untouched", () => {
    const root = governed();
    assert.doesNotMatch(shell(root, "touch README.md").stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

  check("GST17 every rule in the table is refused by both lanes", () => {
    // An earlier version of this check asserted that each basename had "at least one
    // covering rule" -- but the basename was derived from the same array it then searched,
    // so the assertion could not fail. The T2 Critic caught it (C2); it is recorded here
    // because a test that cannot fail is worse than no test, and this one carried a name
    // suggesting it guarded F5.
    //
    // What is actually checked now: both lanes refuse every path in the table. That can
    // fail -- if the shell lane stopped deriving its needles from GATE_STRENGTH_PATHS, or
    // a rule were added whose exact path the write lane matches but whose spelling the
    // shell lane misses, this goes red.
    //
    // Its limits, stated in full because the T3 Critic found the earlier version of this
    // note too generous (K6). It cannot catch a tier absent from BOTH lanes, and -- the
    // case that matters, since it is F5's own shape -- it cannot catch a tier the SHELL
    // lane refuses while the write lane does not. The shell needle is
    // `basename(rule.path)`, so `guard-config.json` covers both `project/` and `.claude/`
    // spellings whether or not the table lists them, and only paths already in the table
    // are iterated here. GST18 names the tiers explicitly for exactly that reason, and the
    // write-lane half below largely duplicates GST01.
    const root = governed();
    for (const rule of GATE_STRENGTH_PATHS) {
      const write = spawnSync(process.execPath, [GUARD], {
        input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: rule.path }, cwd: root }),
        encoding: "utf8",
        cwd: root,
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      });
      assert.notEqual(write.status, 0, `write lane admits ${rule.path}`);
      assert.match(write.stderr ?? "", new RegExp(`Rule ID: ${rule.id}\\b`, "u"));
      assert.match(shell(root, `touch ${rule.path}`).stderr, /GUARD-GATE-STRENGTH-SHELL/u,
        `shell lane admits ${rule.path}`);
    }
  });

  check("GST18 both authority tiers of the guard config are defended", () => {
    // Named rather than derived, so dropping either tier fails loudly instead of shrinking
    // the loop above into agreement with itself.
    const paths = GATE_STRENGTH_PATHS.map((rule) => rule.path);
    assert.ok(paths.includes("project/guard-config.json"), "neutral-tier guard config is unprotected");
    assert.ok(paths.includes(".claude/guard-config.json"), "legacy-tier guard config is unprotected");
    assert.ok(paths.includes("project/pipeline.yaml"), "neutral-tier manifest is unprotected");
    assert.ok(paths.includes(".claude/pipeline.yaml"), "legacy-tier manifest is unprotected");
  });

  check("GST19 a legacy-tier project's guard config is refused through the write lane", () => {
    // The repository is canonically enrolled but still uses the legacy-tier
    // guard-config path, editing the file that names every other guard's protected paths.
    const root = mkdtempSync(join(tmpdir(), "gate-strength-legacy-"));
    roots.push(root);
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "guard-config.json"), JSON.stringify({ protectedTestPaths: [] }));
    enrollFixtureGovernance(root);
    const result = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: ".claude/guard-config.json" }, cwd: root }),
      encoding: "utf8",
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    assert.notEqual(result.status, 0, "the legacy-tier guard config was writable");
    assert.match(result.stderr ?? "", /Rule ID: GS-7/u);
  });

  check("GST20 a real armed GS-6 window lifts an ordinary plugin file but a kernel path stays refused", () => {
    const root = mkdtempSync(join(tmpdir(), "gate-strength-gmw-"));
    roots.push(root);
    execFileSync("git", ["init", "-q"], { cwd: root });
    enrollFixtureGovernance(root);
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: root });
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "plan.md"), "plan\n");
    writeFileSync(join(root, "spec.md"), "spec\n");
    const pair = generateKeyPairSync("ed25519");
    const publicKey = pair.publicKey.export({ type: "spki", format: "pem" });
    const publicKeySha256 = createHash("sha256").update(publicKey).digest("hex");
    writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"],
      trustAnchor: { keyReference: "gst-e2e", publicKeySha256 },
    }));
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["commit", "-q", "-m", "gmw-fixture"], { cwd: root });
    const livePluginRoot = livePluginRoots()[0];
    const { intent, request } = prepareGuardMaintenanceWindowRequest({
      rootDir: root, scopeRuleIds: ["GS-6"], ttlSeconds: 300, reason: "GST20",
      featureId: "gst20", planSha256: createHash("sha256").update("plan\n").digest("hex"),
      specSha256: createHash("sha256").update("spec\n").digest("hex"), policyRevision: "gst20-v1", livePluginRoot,
      authorshipMode: "goldfish-dispatch",
    });
    const proof = {
      schema: PO_APPROVAL_PROOF_SCHEMA, intentSha256: intent.sha256, keyReference: "gst-e2e", publicKey,
      signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), pair.privateKey).toString("base64"),
    };
    installGuardMaintenanceWindow({ rootDir: root, request, anchors: [{ keyReference: "gst-e2e", publicKeySha256 }], proof, livePluginRoot });

    const ordinary = ask(root, join(PLUGIN_ROOT, "hooks", "codex-slicing-hint.mjs"));
    assert.equal(ordinary.blocked, false, "ordinary plugin file should be lifted under the active window");
    assert.match(ordinary.stderr, /guard-maintenance-window.*GS-6 lifted/u);

    const kernel = ask(root, join(PLUGIN_ROOT, "hooks", "guard-gate-strength.mjs"));
    assert.equal(kernel.blocked, true, "kernel path must stay refused under the SAME active window");
    assert.doesNotMatch(kernel.stderr, /lifted/u);
    const kernel2 = ask(root, join(PLUGIN_ROOT, "hooks", "hooks.json"));
    assert.equal(kernel2.blocked, true);
  });

  // ---- ADR-0059 Decision 3 / its follow-up on this guard specifically: the
  // always-attempt-consume-first lift for GS-1..GS-5/GS-7, and the GS-6 exclusion
  // that stays completely unchanged. Fixture helpers mirror
  // guard-testpath-override.test.mjs's own `arm()` shape (denial -> plan ->
  // prepare-authorization -> authorize) rather than reinventing it, plus a second
  // arming path for the genuine detached-signature route this guard also offers.
  function governedGit({ mode = "chat", trustAnchor = null } = {}) {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-hgo-"));
    roots.push(base);
    mkdirSync(join(base, "project"), { recursive: true });
    writeFileSync(join(base, "pipeline.user.yaml"), `schema: "pipeline.user.v3"\ngates:\n  push_approval: "${mode}"\n`);
    writeFileSync(join(base, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(base, "project", "guard-config.json"), '{"protectedTestPaths":[]}\n');
    const policy = trustAnchor
      ? { schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"], trustAnchor }
      : { schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"] };
    writeFileSync(join(base, "project", "critical-human-proof.json"), JSON.stringify(policy));
    writeFileSync(join(base, "README.md"), "# fixture\n");
    execFileSync("git", ["init", "-q"], { cwd: base });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: base });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: base });
    execFileSync("git", ["add", "-A"], { cwd: base });
    execFileSync("git", ["commit", "-q", "-m", "fixture"], { cwd: base });
    enrollFixtureGovernance(base);
    return base;
  }

  function makeUnusableOverrideStore(root) {
    const agentPipelineDir = join(root, ".git", "agent-pipeline");
    const overrideStore = join(agentPipelineDir, "human-guard-overrides");
    const target = join(root, "unusable-override-store-target");
    mkdirSync(agentPipelineDir, { recursive: true });
    mkdirSync(target);
    // HGO requires a physical private directory at the Git common-dir path.
    // This disposable symlink reaches its typed HGO-STORAGE refusal before any
    // route record can be created.
    symlinkSync(target, overrideStore, "dir");
    return target;
  }

  function keyPair() {
    const pair = generateKeyPairSync("ed25519");
    const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" });
    return {
      privateKey: pair.privateKey,
      publicKeyPem,
      publicKeySha256: createHash("sha256").update(publicKeyPem).digest("hex"),
    };
  }

  function denialFor(rule) {
    return `${rule.id}: ${rule.reason}`;
  }

  // E16 (elephant-decisions-2026-10-19): the chat arming ceremony reads the real fd 0 and cannot be driven from a test, so the
  // cases that claim what happens AFTER arming (admission, single use, GS-6 never lifted) arm through the signature route with
  // an ephemeral Ed25519 key; GST22 proves admission does not depend on the route or the committed mode.
  const ARM_PAIR = keyPair();
  const ARM_KEY_REFERENCE = "gst-hgo-arm";
  function armForAdmission(root, toolInput, denialReason, opts = {}) {
    return armBySignature(root, toolInput, denialReason, { ...opts, pair: ARM_PAIR, keyReference: ARM_KEY_REFERENCE,
      trustPolicy: { keyReference: ARM_KEY_REFERENCE, publicKeySha256: ARM_PAIR.publicKeySha256 } });
  }

  /**
   * The genuine detached-signature chain (ADR-0059 Decision 1): denial -> plan ->
   * prepare (fixed HGO_SIGNATURE_REASON text) -> sign the rebuilt PO-approval intent
   * -> authorize-by-signature. No in-session `activate` step exists for this path;
   * presence of a verified signature IS the authorization.
   */
  function armBySignature(root, toolInput, denialReason, { toolName = "Edit", pair, keyReference, trustPolicy = null } = {}) {
    const denials = [{ guard: "guard-gate-strength.mjs", reason: denialReason }];
    const shared = { rootDir: root, pluginRoot: PLUGIN_ROOT, scriptPath: OVERRIDE_SCRIPT };
    const recorded = recordHumanGuardDenial({ ...shared, toolName, toolInput, denials });
    assert.equal(recorded.status, "planned", `denial not plannable: ${JSON.stringify(recorded)}`);
    const { requestSha256 } = recorded;
    const planned = planHumanGuardOverride({ ...shared, requestSha256 });
    const prepared = prepareHumanGuardOverrideAuthorization({
      ...shared, requestSha256, planSha256: planned.planSha256, reason: HGO_SIGNATURE_REASON,
    });
    const intent = createPoApprovalIntent({
      kind: "guard-override",
      featureId: "human-guard-override",
      planSha256: createHash("sha256").update("pipeline.human-guard-override-signature-plan.v1").digest("hex"),
      specSha256: createHash("sha256").update("pipeline.human-guard-override-signature-spec.v1").digest("hex"),
      candidate: { commit: planned.repository.head, tree: planned.repository.tree },
      policyRevision: "human-guard-override-signature-v1",
      subjectSha256: prepared.selectionSha256,
      decision: "authorize",
    });
    const proof = {
      schema: PO_APPROVAL_PROOF_SCHEMA,
      intentSha256: intent.sha256,
      keyReference,
      publicKey: pair.publicKeyPem,
      signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), pair.privateKey).toString("base64"),
    };
    const armed = authorizeHumanGuardOverrideBySignature({
      ...shared, requestSha256, planSha256: planned.planSha256, proof, ...(trustPolicy ? { trustPolicy } : {}),
    });
    assert.equal(armed.status, "armed", `signature arming failed: ${JSON.stringify(armed)}`);
    return { planSha256: planned.planSha256, requestSha256 };
  }

  /** A GS-6 target that lives INSIDE the fixture itself, via a declared plugin root. */
  function declaredLivePluginFixture({ mode = "chat" } = {}) {
    const base = governedGit({ mode });
    const declaredRoot = join(base, "declared-plugin");
    mkdirSync(join(declaredRoot, "hooks"), { recursive: true });
    mkdirSync(join(declaredRoot, ".claude-plugin"), { recursive: true });
    writeFileSync(join(declaredRoot, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "pipeline-core", version: "0.0.0-fixture" }));
    writeFileSync(join(declaredRoot, "hooks", "some-guard.mjs"), "// fixture\n");
    return { base, declaredRoot, targetFile: join(declaredRoot, "hooks", "some-guard.mjs") };
  }

  check("GST21 an armed capability admits the exact bound edit to a GS-1..GS-5/GS-7 path", () => {
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const root = governedGit({ mode: "chat" });
    assert.equal(ask(root, rule.path).blocked, true, "precondition: refused while unarmed");
    armForAdmission(root, { file_path: rule.path }, denialFor(rule));
    const { blocked, stderr } = ask(root, rule.path);
    assert.equal(blocked, false, `armed capability did not admit the edit:\n${stderr}`);
    assert.match(stderr, /\[pipeline-human-override\] guard-gate-strength GS-4: exact one-time capability consumed/u);
  });

  check("GST22 a signature-armed capability admits it regardless of the committed mode", () => {
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-3");
    const pair = keyPair();
    const trustAnchor = { keyReference: "gst-hgo-signature", publicKeySha256: pair.publicKeySha256 };
    // Armed and consumed once with the committed mode at "signature" (this repository's
    // actual default), once at "chat" -- proving admission does not depend on either.
    for (const mode of ["signature", "chat"]) {
      const root = governedGit({ mode, trustAnchor });
      const absolutePath = join(root, rule.path);
      assert.equal(ask(root, absolutePath).blocked, true, `precondition (mode=${mode}): refused while unarmed`);
      armBySignature(root, { file_path: absolutePath }, denialFor(rule), { pair, keyReference: "gst-hgo-signature" });
      const { blocked, stderr } = ask(root, absolutePath);
      assert.equal(blocked, false, `mode=${mode}: signature-armed capability was not admitted:\n${stderr}`);
      assert.match(stderr, /\[pipeline-human-override\] guard-gate-strength GS-3: exact one-time capability consumed/u, `mode=${mode}`);
    }
  });

  check("GST23 with nothing armed, the refusal names the mode-appropriate next command", () => {
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");

    const chatStderr = ask(governedGit({ mode: "chat" }), rule.path).stderr;
    assert.match(chatStderr, /plan --repo/u);
    assert.match(chatStderr, /prepare-authorization --repo/u);
    assert.match(chatStderr, /--selection-sha256/u);
    assert.match(chatStderr, /--activate/u);
    assert.doesNotMatch(chatStderr, /authorize-by-signature/u);

    const sigStderr = ask(governedGit({ mode: "signature" }), rule.path).stderr;
    assert.match(sigStderr, /plan --repo/u);
    // Slice A2-c4 (PO decision 2026-10-27): signature mode prints plan, then ONE continuation
    // sentence (agent runs prepare-for-signature; the person gets exactly one sign-intent command;
    // the agent imports the proof by the full path that command writes) and the single
    // prepare-for-signature line. The former four-step text (prepare-authorization,
    // emit-signature-digest, sign-intent with the intent placeholder, authorize-by-signature with the
    // proof placeholder) is replaced by the equivalent assertions on the new text plus refusals.
    assert.match(
      sigStderr,
      /Then, in this session, the agent runs prepare-for-signature[^\n]*gates\.human_approval is "signature"[^\n]*exactly one sign-intent command[^\n]*authorize-by-signature by the full path that command writes:\n[^\n]*prepare-for-signature --repo[^\n]*--request-sha256/u,
    );
    assert.doesNotMatch(sigStderr, /prepare-authorization/u);
    assert.doesNotMatch(sigStderr, /emit-signature-digest/u);
    assert.doesNotMatch(sigStderr, /<intent-sha256-from-emit-signature-digest>/u);
    assert.doesNotMatch(sigStderr, /<proof-path-from-sign-intent>/u);
    assert.doesNotMatch(sigStderr, /<plan-sha256/u);
    assert.doesNotMatch(sigStderr, /--activate/u);
    assert.doesNotMatch(sigStderr, /--selection-sha256/u);

    assert.doesNotMatch(chatStderr, /sign-intent|human-held Ed25519 key/u,
      "chat mode must not advertise a signature ceremony");
  });

  check("GST24 an unusable override store leaves the refusal exactly as it was", () => {
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const root = governedGit();
    const untouchedTarget = makeUnusableOverrideStore(root);
    const { blocked, stderr } = ask(root, rule.path);
    assert.equal(blocked, true, "a broken override store must not become an authorization");
    assert.match(stderr, new RegExp(`Rule ID: ${rule.id}\\b`, "u"));
    assert.doesNotMatch(stderr, /--request-sha256/u);
    assert.doesNotMatch(stderr, /capability consumed/u);
    assert.doesNotMatch(stderr, /Human override available/u);
    assert.match(stderr, /planning the route failed with code=HGO-STORAGE/u);
    assert.deepEqual(readdirSync(untouchedTarget), [], "unusable storage must not receive route records");
  });

  check("GST25 a capability bound to a different edit does not admit this one", () => {
    const ruleA = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const ruleB = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-3");
    const root = governedGit({ mode: "chat" });
    armForAdmission(root, { file_path: ruleA.path }, denialFor(ruleA));
    const { blocked, stderr } = ask(root, ruleB.path);
    assert.equal(blocked, true, "a capability bound elsewhere admitted this edit");
    assert.match(stderr, new RegExp(`Rule ID: ${ruleB.id}\\b`, "u"));
    assert.doesNotMatch(stderr, /capability consumed/u);
  });

  check("GST26 the capability is single-use: the same edit is refused again", () => {
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const root = governedGit({ mode: "chat" });
    armForAdmission(root, { file_path: rule.path }, denialFor(rule));
    assert.equal(ask(root, rule.path).blocked, false, "precondition: first use is admitted");
    const { blocked, stderr } = ask(root, rule.path);
    assert.equal(blocked, true, "a consumed capability was accepted a second time");
    assert.doesNotMatch(stderr, /capability consumed/u);
  });

  check("GST27 GS-6 is never lifted by this path, even with a real, valid, exactly-matching armed capability", () => {
    // The exclusion most worth pinning (ADR-0059's follow-up decision): GS-1..GS-5/GS-7
    // get the always-attempt-consume-first lift, GS-6 never does, and no special-casing
    // is needed to prove it -- the code path that would consume never runs for GS-6 at
    // all. Proven the hard way: a genuinely armed capability, built to match EXACTLY
    // what the guard would need to consume for this edit if it ever tried to, still
    // does not admit it.
    const { base, declaredRoot, targetFile } = declaredLivePluginFixture({ mode: "chat" });
    const before = ask(base, targetFile, { CLAUDE_PLUGIN_ROOT: declaredRoot });
    assert.equal(before.blocked, true);
    assert.match(before.stderr, /Rule ID: GS-6\b/u, "precondition: the declared root is not classified GS-6");

    armForAdmission(base, { file_path: targetFile }, denialFor(LIVE_PLUGIN_RULE));

    const { blocked, stderr } = ask(base, targetFile, { CLAUDE_PLUGIN_ROOT: declaredRoot });
    assert.equal(blocked, true, "GS-6 was lifted by an armed HGO capability");
    assert.match(stderr, /Rule ID: GS-6\b/u);
    assert.doesNotMatch(stderr, /capability consumed/u);
    assert.doesNotMatch(stderr, /lifted/u);
    assert.match(stderr, /no in-session override/u);
  });

  check("GST28 the HGO consume call is reached only when the matched rule is not GS-6", () => {
    // A static companion to GST27: the consume call site itself must be lexically
    // inside the `matched !== LIVE_PLUGIN_RULE` block, not merely behaved-as-if by
    // this fixture's particular inputs.
    const source = readFileSync(GUARD, "utf8");
    const guardIndex = source.indexOf("if (matched !== LIVE_PLUGIN_RULE) {");
    const consumeIndex = source.indexOf("consumeHumanGuardOverride({");
    assert.ok(guardIndex > 0 && consumeIndex > 0, "expected both the GS-6 exclusion guard and the consume call");
    assert.ok(guardIndex < consumeIndex, "the consume call is not gated behind the GS-6 exclusion");
  });

  check("GST29 the refusal text differs: GS-6 states there is no in-session override, the lifted rules do not", () => {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-text-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated, ungoverned\n");
    const gs6 = ask(base, join(PLUGIN_ROOT, "hooks", "codex-slicing-hint.mjs"));
    assert.equal(gs6.blocked, true);
    assert.match(gs6.stderr, /no in-session override/u);

    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const lifted = ask(governed(), rule.path);
    assert.equal(lifted.blocked, true);
    assert.doesNotMatch(lifted.stderr, /no in-session override/u);
  });

  check("GST30 an unusable override store still says a route was attempted, and what the attempt hit", () => {
    // Moved here from lib/human-guard-override.test.mjs, which hosted it only because this
    // suite is TP-6 protected and no maintenance window was open when NOVA-HGOSIG-ROUTE-1
    // landed it. It spawns this guard end to end, so it belongs beside the guard it
    // describes; the library suite keeps the renderer's own direct unit cases.
    //
    // GST24 above pins the half that must NOT change -- an unusable store is not an
    // authorization, so the refusal stands, no route is printed and nothing is consumed;
    // those assertions are not repeated here. This is the other half (ADR-0059 Decision 4):
    // the denial now says a route was ATTEMPTED and names the typed code the attempt hit,
    // instead of being byte-identical to a rule that has no override at all -- which for
    // this guard is a real, adjacent case (GS-6, pinned by GST29). The active Git
    // fixture's private HGO directory is replaced by a symlink so storage refuses
    // with its actual typed HGO-STORAGE code before any route record can be written.
    const rule = GATE_STRENGTH_PATHS.find((entry) => entry.id === "GS-4");
    const root = governedGit();
    const untouchedTarget = makeUnusableOverrideStore(root);
    const { blocked, stderr } = ask(root, rule.path);
    assert.equal(blocked, true, "a broken override store must not become an authorization");
    assert.match(stderr, /Rule ID: GS-4\b/u);
    assert.match(
      stderr,
      /No human override route is offered for this exact edit; the guard attempted to plan one\.\nReason: planning the route failed with code=HGO-STORAGE\./u,
      `the route-less denial said nothing about why:\n${stderr}`,
    );
    // The reason discloses nothing beyond the typed code: exactly two lines, no path
    // separator, and never the repository root.
    const block = stderr.slice(stderr.indexOf("No human override route is offered")).trim();
    assert.equal(block.split("\n").length, 2, block);
    assert.doesNotMatch(block, /[\\/]/u, `the reason leaked a path separator:\n${block}`);
    assert.ok(!block.includes(root), "the reason leaked the repository root");
    assert.deepEqual(readdirSync(untouchedTarget), [], "unusable storage must not receive route records");
  });

  // ---- LIFTRULES-2: no refusal anywhere in the guard family may advertise hand-editing a
  // governed file as the escape hatch (ADR-0059's 2026-08-08 companion instruction to
  // Decision 6). GST31 is a source-text regression pin across all three governed hook files
  // (this one, the shell lane, and guard-testpath.mjs); GST32 pins the kernel-path GS-6
  // refusal's runtime content specifically, since it is the one branch that must say "no
  // route" rather than name one.
  const GATE_TESTPATH_GUARD = join(HOOKS, "guard-testpath.mjs");
  const HAND_EDIT_PATTERN = /\bPO\b[\s\S]{0,40}\bedits?\b[\s\S]{0,100}\boutside\b[\s\S]{0,40}\bsession\b/iu;

  check("GST31 no refusal text in the three governed hook files advertises hand-editing a governed file as the escape hatch", () => {
    for (const file of [GUARD, LIFECYCLE_GUARD, GATE_TESTPATH_GUARD]) {
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, HAND_EDIT_PATTERN, `${file} still advertises hand-editing as a route`);
    }
  });

  check("GST32 the kernel-path GS-6 refusal says no route exists and why, and names no file to edit", () => {
    const base = mkdtempSync(join(tmpdir(), "gate-strength-kernel-noroute-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated, ungoverned\n");
    for (const target of ["hooks/guard-gate-strength.mjs", "hooks/hooks.json", "lib/guard-maintenance-window.mjs"]) {
      const { blocked, stderr } = ask(base, join(PLUGIN_ROOT, target));
      assert.equal(blocked, true, `${target} must stay refused`);
      assert.match(stderr, /Rule ID: GS-6\b/u);
      assert.match(stderr, /no route to lift this refusal/iu, `${target}: refusal did not say plainly that no route exists`);
      assert.match(stderr, /NEVER_LIFTABLE_KERNEL_PATHS/u, `${target}: refusal did not explain why (kernel-path membership)`);
      assert.doesNotMatch(stderr, HAND_EDIT_PATTERN, `${target}: refusal named a hand-editing route`);
      assert.doesNotMatch(stderr, /guard-maintenance-window\.mjs" (?:prepare|install)/u,
        `${target}: kernel refusal must not print a GMW command -- none exists for this path`);
      assert.doesNotMatch(stderr, /sign-intent|authorize-by-signature|human-held Ed25519 key/u,
        `${target}: a never-liftable kernel refusal must not print an HGO signature ceremony`);
    }
  });

  // Self-application (ADR-0015): this repo's own checkout is a real governed root
  // (has project/pipeline.json, GOVERNANCE_MARKERS), and its own
  // plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs is a real file at the
  // path the exemption's PLUGIN_ROOT resolves to when THIS test file's own sibling
  // guard-lifecycle-ready.mjs is loaded in-process. That is exactly the shape AC-5
  // needs: the same real command, not a synthetic tmpdir fixture the exempt script
  // cannot physically live inside.
  const PROJECT_ROOT = join(PLUGIN_ROOT, "..", "..");

  const FORBIDDEN_WRITE_APIS = [
    "writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "renameSync", "unlinkSync",
    "openSync", "createWriteStream", "cpSync", "copyFileSync", "symlinkSync", "truncateSync",
    "chmodSync", "utimesSync",
  ];
  const FORBIDDEN_PROMISE_WRITE_APIS = FORBIDDEN_WRITE_APIS
    .filter((name) => name !== "createWriteStream")
    .map((name) => name.replace(/Sync$/u, ""));

  const HARDENED_READ_ONLY_FD = "lib/hardened-read-only-fd.mjs";
  const OPEN_WORD = /\bopenSync\b/gu;

  function importsFsPromises(source) {
    return /from\s+["']node:fs\/promises["']/u.test(source) || /from\s+["']fs\/promises["']/u.test(source);
  }

  function relativeImportSpecifiers(source) {
    const specifiers = new Set();
    const staticRe = /\bfrom\s+["'](\.\.?\/[^"']+)["']/gu;
    const dynamicRe = /\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/gu;
    // QG-04: doc comments may quote an import line (lib/architecture-entry-readiness.mjs does); only real code is followed.
    const code = source.split("\n").filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
    for (const re of [staticRe, dynamicRe]) {
      let match;
      while ((match = re.exec(code)) !== null) specifiers.add(match[1]);
    }
    return [...specifiers];
  }

  // PO decision D89 (2026-10-22, option C) and C72 GST33b (PO 2026-11-30, option c): decoupling lib/critic-course-admission.mjs
  // from the read-only preflight is a six-step cascade through kernel paths and scripts/pipeline-state.mjs (agent analysis
  // ALF-I1-GST33), and moving code alone cannot close GST33 (the read path may repair a Windows directory ACL, see
  // intendedWrite). The preflight's import of these two modules is therefore a DOCUMENTED-INTENT rule WITHOUT a due date: the
  // GST33 walk does not descend into them, and the preflight only takes their named read entry points, which GST33b
  // machine-pins (GST33_EXCEPTION_READ_ENTRY_POINTS below). The rule is not a pattern: two exact plugin-relative paths, each
  // with a reason, an owner, the decision and the write it intends; a third path or another imported name needs a new PO decision.
  const GST33_ACCEPTED_EXCEPTIONS = new Map([
    ["lib/critic-course-admission.mjs", {
      reason: "full admission composer reaches write-capable modules; the preflight calls only its read entry points",
      owner: "Coordinator",
      decision: "D89 + C72 GST33b, PO 2026-11-30",
      intendedWrite: "on Windows the course-admission read (readCriticCourseAdmission, through assertFeatureCriticReviewUnitOwnership in lib/critic-generic-batch.mjs) may repair the owned private directory ACL through critic-generic-batch context(): repairOwnedWindowsPrivateDirectory and ensureAgentPipelineRoot; no other write",
    }],
    ["lib/dispatch-budget-launch-observation.mjs", {
      reason: "reaches hooks/guard-dispatch-budget.mjs; the preflight calls only the launch-observation read",
      owner: "Coordinator",
      decision: "D89 + C72 GST33b, PO 2026-11-30",
      intendedWrite: "none: readDispatchBudgetLaunchObservation only reads the launch observation; the module is excepted for its import closure alone",
    }],
  ]);

  // Walks a script's source and its transitive PLUGIN-LOCAL relative imports only (bare
  // specifiers like "node:fs" are never followed). AC-3's honesty check: this is what
  // turns "provably write-free" in guard-lifecycle-ready.mjs's comment from a claim into
  // something verified on every run.
  function walkPluginLocalSource(entryAbsolutePath, pluginRoot, visited = new Set()) {
    if (visited.has(entryAbsolutePath)) return [];
    visited.add(entryAbsolutePath);
    const source = readFileSync(entryAbsolutePath, "utf8");
    const files = [{ path: entryAbsolutePath, source }];
    for (const specifier of relativeImportSpecifiers(source)) {
      const resolved = resolve(dirname(entryAbsolutePath), specifier);
      const relPath = relative(pluginRoot, resolved);
      if (relPath === "" || relPath.startsWith("..")) continue; // plugin-local only
      if (GST33_ACCEPTED_EXCEPTIONS.has(relPath.replaceAll("\\", "/"))) continue; // D89 + GST33b: accepted, named, documented-intent exception (read entry points machine-pinned by GST33b)
      files.push(...walkPluginLocalSource(resolved, pluginRoot, visited));
    }
    return files;
  }

  check("GST33 every GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS entry, and its transitive plugin-local imports, carry no filesystem-write API", () => {
    assert.ok(GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS.length > 0, "the exempt set must not be empty for this test to mean anything");
    for (const entry of GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS) {
      const entryPath = join(PLUGIN_ROOT, entry.path);
      const visited = walkPluginLocalSource(entryPath, PLUGIN_ROOT);
      assert.ok(visited.length > 0, `no source found for ${entry.path}`);
      for (const { path: filePath, source } of visited) {
        // C72 W6-DC2: the one hardened read-only open file is admitted for the open-call word only while GST33c's proof holds for its bytes.
        for (const api of forbiddenApisFor(relative(PLUGIN_ROOT, filePath).replaceAll("\\", "/"), source)) {
          assert.doesNotMatch(source, new RegExp(`\\b${api}\\b`, "u"), `${filePath} calls forbidden write API ${api}`);
        }
        if (importsFsPromises(source)) {
          for (const api of FORBIDDEN_PROMISE_WRITE_APIS) {
            assert.doesNotMatch(source, new RegExp(`\\b${api}\\s*\\(`, "u"), `${filePath} calls forbidden fs/promises write API ${api}() (imports node:fs/promises)`);
          }
        }
      }
    }
  });

  // GST33b's machine proof of the documented intent: the read entry points the walked files may import from the two excepted modules,
  // measured from the imports of the preflight and of the files the walk visits. Anything else a walked file takes from them (a
  // write-capable export, a default or namespace import, a side-effect import, a dynamic import) is a problem.
  const GST33_EXCEPTION_READ_ENTRY_POINTS = new Map([
    ["lib/critic-course-admission.mjs", new Set([
      "COURSE_EVIDENCE_GAP_CODES", "classifyRegisteredEvidenceOnlyCommits", "criticCourseDeclaresPredecessor", "criticCourseParentDetail",
      "criticCourseParentRepair", "criticCourseRepair", "deriveCriticCourseRegistrationCommit", "locateCourseEvidenceGap",
      "readCriticCourseAdmission", "resolveRetainedCriticCourseRecords",
    ])],
    ["lib/dispatch-budget-launch-observation.mjs", new Set(["readDispatchBudgetLaunchObservation"])],
  ]);

  // Returns { problems, imported }: every static, re-exporting, side-effect or dynamic import in `source` that resolves to an excepted
  // module, as a problem unless each imported name is on that module's allow-list, and the names imported per excepted module.
  function closureExceptionImports(source, filePath) {
    const problems = [], imported = new Map();
    const code = source.split("\n").filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
    const exceptedPath = (specifier) => {
      const relPath = relative(PLUGIN_ROOT, resolve(dirname(filePath), specifier)).replaceAll("\\", "/");
      return GST33_EXCEPTION_READ_ENTRY_POINTS.has(relPath) ? relPath : null;
    };
    const take = (relPath, name) => {
      if (!imported.has(relPath)) imported.set(relPath, new Set());
      imported.get(relPath).add(name);
      if (!GST33_EXCEPTION_READ_ENTRY_POINTS.get(relPath).has(name)) problems.push(`${relPath}: "${name}" is not a named read entry point`);
    };
    const staticRe = /\b(?:import|export)\s*(\{[^}]*\}|\*(?:\s*as\s+[\w$]+)?|[\w$]+(?:\s*,\s*\{[^}]*\})?)\s*from\s*["'](\.\.?\/[^"']+)["']/gu;
    for (const match of code.matchAll(staticRe)) {
      const relPath = exceptedPath(match[2]);
      if (relPath === null) continue;
      const names = [...match[1].matchAll(/\{([^}]*)\}/gu)].flatMap((braces) => braces[1].split(",")).map((part) => part.trim().split(/\s+as\s+/u)[0]).filter((name) => name !== "");
      if (/^\*/u.test(match[1])) names.push("* (namespace)");
      if (/^[\w$]/u.test(match[1])) names.push("default");
      for (const name of names) take(relPath, name);
    }
    for (const match of code.matchAll(/\bimport\s*["'](\.\.?\/[^"']+)["']/gu)) {
      const relPath = exceptedPath(match[1]);
      if (relPath !== null) take(relPath, "(side-effect import)");
    }
    for (const match of code.matchAll(/\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/gu)) {
      const relPath = exceptedPath(match[1]);
      if (relPath !== null) take(relPath, "(dynamic import)");
    }
    return { problems, imported };
  }

  check("GST33b the two accepted closure exceptions are a documented-intent rule with no due date: existing modules, a reason, an owner, a decision and the intended write; the walked files import only their named read entry points", () => {
    assert.ok(GST33_ACCEPTED_EXCEPTIONS.size <= 2, "the exception list must not grow without a new PO decision");
    assert.deepEqual([...GST33_ACCEPTED_EXCEPTIONS.keys()].sort(), [...GST33_EXCEPTION_READ_ENTRY_POINTS.keys()].sort(), "every accepted exception needs exactly one read-entry-point allow-list");
    for (const [relPath, entry] of GST33_ACCEPTED_EXCEPTIONS) {
      assert.ok(existsSync(join(PLUGIN_ROOT, relPath)), `${relPath} no longer exists: remove its exception`);
      for (const field of ["reason", "owner", "decision", "intendedWrite"]) {
        assert.ok(typeof entry[field] === "string" && entry[field].trim() !== "", `${relPath} needs a non-empty ${field}`);
      }
      assert.equal("due" in entry, false, `${relPath}: the exception is a documented-intent rule without a due date`);
    }
    // The proof over the real walk: every entry's files import only allow-listed names, and each allow-list is exactly what is imported.
    const importedByPath = new Map([...GST33_EXCEPTION_READ_ENTRY_POINTS.keys()].map((relPath) => [relPath, new Set()]));
    let entryPreflight = null;
    for (const entry of GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS) {
      for (const { path: filePath, source } of walkPluginLocalSource(join(PLUGIN_ROOT, entry.path), PLUGIN_ROOT)) {
        const { problems, imported } = closureExceptionImports(source, filePath);
        assert.deepEqual(problems, [], `${filePath} takes more than a named read entry point from an excepted module`);
        for (const [relPath, names] of imported) for (const name of names) importedByPath.get(relPath).add(name);
        if (relative(PLUGIN_ROOT, filePath).replaceAll("\\", "/") === entry.path) entryPreflight ??= { filePath, source };
      }
    }
    for (const [relPath, allowed] of GST33_EXCEPTION_READ_ENTRY_POINTS) {
      assert.deepEqual([...importedByPath.get(relPath)].sort(), [...allowed].sort(), `${relPath}: the allow-list must equal the names the walked files import (an unused name widens the proof; trim it)`);
    }
    // The proof is sensitive: a write-capable name, an alias onto a read name, a namespace, default, side-effect, re-export or dynamic
    // import of an excepted module, or a second statement over several lines, each fail; an allow-listed name and a comment do not.
    assert.ok(entryPreflight !== null, "the preflight entry must be walked");
    const probe = (extra) => closureExceptionImports(`${entryPreflight.source}\n${extra}\n`, entryPreflight.filePath).problems;
    for (const extra of [
      'import { prepareRegisteredCriticDeltaRequest } from "../lib/critic-course-admission.mjs";',
      'import { prepareRegisteredCriticDeltaRequest as readCriticCourseAdmission } from "../lib/critic-course-admission.mjs";',
      'import {\n  readCriticCourseAdmission,\n  prepareRegisteredCriticCourseAlias\n} from "../lib/critic-course-admission.mjs";',
      'import * as admission from "../lib/critic-course-admission.mjs";',
      'import admission from "../lib/critic-course-admission.mjs";',
      'import "../lib/dispatch-budget-launch-observation.mjs";',
      'export { writeDispatchBudgetLaunchObservation } from "../lib/dispatch-budget-launch-observation.mjs";',
      'const lazy = await import("../lib/critic-course-admission.mjs");',
    ]) assert.notDeepEqual(probe(extra), [], `an extra import must fail the proof: ${extra}`);
    for (const extra of [
      'import { readCriticCourseAdmission as readAdmission } from "../lib/critic-course-admission.mjs";',
      '// import { prepareRegisteredCriticDeltaRequest } from "../lib/critic-course-admission.mjs";',
      'import { somethingElse } from "../lib/critic-generic-batch.mjs";',
    ]) assert.deepEqual(probe(extra), [], `a read entry point, a comment or another module must not fail the proof: ${extra}`);
  });

  // C72 W6-DC2: the one hardened read-only file open is machine-proven, not excepted. `lib/hardened-read-only-fd.mjs` is the only file
  // the GST33 walk lets hold the open-call word, and only while this proof holds: exactly one open call (plus its import), exactly two
  // arguments, the flag built only from O_RDONLY and O_NOFOLLOW, and no other forbidden write API.
  function hardenedReadOnlyOpenProblems(source) {
    const problems = [];
    for (const api of FORBIDDEN_WRITE_APIS) {
      if (api !== "openSync" && new RegExp(`\\b${api}\\b`, "u").test(source)) problems.push(`calls forbidden write API ${api}`);
    }
    if (importsFsPromises(source)) problems.push("imports node:fs/promises");
    const code = source.split("\n").filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
    const mentions = source.match(OPEN_WORD) ?? [];
    const imports = code.match(/\bimport\s*\{[^}]*\bopenSync\b[^}]*\}\s*from\s*["']node:fs["']/gu) ?? [];
    const calls = [...code.matchAll(/\bopenSync\s*\(/gu)];
    if (calls.length !== 1) { problems.push(`holds ${calls.length} open calls, not exactly one`); return problems; }
    if (imports.length !== 1 || mentions.length !== 2) problems.push("the open-call word appears outside its one import and its one call");
    let depth = 0, index = calls[0].index + calls[0][0].length - 1, start = index + 1, end = -1;
    const args = [];
    for (; index < code.length; index += 1) {
      const char = code[index];
      if (char === "(") depth += 1;
      else if (char === ")") { depth -= 1; if (depth === 0) { end = index; break; } }
      else if (char === "," && depth === 1) { args.push(code.slice(start, index)); start = index + 1; }
    }
    if (end === -1) { problems.push("the open call is not closed"); return problems; }
    args.push(code.slice(start, end));
    if (args.length !== 2) { problems.push(`the open call has ${args.length} arguments, not exactly path and flag`); return problems; }
    const flag = args[1];
    if (!/\bconstants\.O_RDONLY\b/u.test(flag)) problems.push("the open flag does not contain O_RDONLY");
    const rest = flag.replace(/\bconstants\.O_RDONLY\b/gu, "").replace(/\bconstants\.O_NOFOLLOW\b/gu, "").replace(/\?\?|[|()0\s]/gu, "");
    if (rest !== "") problems.push(`the open flag holds more than O_RDONLY and O_NOFOLLOW: ${rest}`);
    return problems;
  }
  function forbiddenApisFor(relPath, source) {
    const proven = relPath === HARDENED_READ_ONLY_FD && hardenedReadOnlyOpenProblems(source).length === 0;
    return proven ? FORBIDDEN_WRITE_APIS.filter((api) => api !== "openSync") : FORBIDDEN_WRITE_APIS;
  }

  check("GST33c lib/hardened-read-only-fd.mjs holds exactly one open call, built from O_RDONLY and O_NOFOLLOW only, and no other write API; a wider flag fails", () => {
    const file = join(PLUGIN_ROOT, HARDENED_READ_ONLY_FD);
    assert.ok(existsSync(file), `${HARDENED_READ_ONLY_FD} must exist: it is the one module that holds the read-only no-follow open`);
    const source = readFileSync(file, "utf8");
    assert.deepEqual(hardenedReadOnlyOpenProblems(source), [], `${HARDENED_READ_ONLY_FD} breaks the read-only open proof`);
    assert.match(source, /constants\.O_RDONLY\s*\|\s*\(constants\.O_NOFOLLOW \?\? 0\)/u, "the real flag must stay O_RDONLY | (O_NOFOLLOW ?? 0)");
    for (const flag of ["O_WRONLY", "O_RDWR", "O_CREAT", "O_TRUNC", "O_APPEND"]) {
      for (const [label, variant] of [
        ["added to the flag", source.replace("constants.O_RDONLY | ", `constants.O_RDONLY | constants.${flag} | `)],
        ["replacing O_RDONLY", source.replace("constants.O_RDONLY", `constants.${flag}`)],
        ["replacing O_NOFOLLOW", source.replace("constants.O_NOFOLLOW", `constants.${flag}`)],
      ]) {
        assert.notEqual(variant, source, `fixture ${flag} ${label} must change the source`);
        assert.notDeepEqual(hardenedReadOnlyOpenProblems(variant), [], `a flag holding ${flag} (${label}) must fail the proof`);
      }
    }
    assert.notDeepEqual(hardenedReadOnlyOpenProblems(source.replace(/openSync\(path, [^\n]*\);/u, "openSync(path, flag, 0o600);")), [], "a variable flag with a mode must fail the proof");
    assert.notDeepEqual(hardenedReadOnlyOpenProblems(`${source}\nexport const again = () => openSync(path, constants.O_RDONLY);\n`), [], "a second open call must fail the proof");
    assert.notDeepEqual(hardenedReadOnlyOpenProblems(`${source}\nwriteFileSync(path, "x");\n`), [], "another write API must fail the proof");
    assert.deepEqual(forbiddenApisFor("lib/other.mjs", source), FORBIDDEN_WRITE_APIS, "no other file is ever admitted to hold the open call");
    assert.ok(!forbiddenApisFor(HARDENED_READ_ONLY_FD, source).includes("openSync"), "the proven file alone is admitted");
    assert.ok(forbiddenApisFor(HARDENED_READ_ONLY_FD, source.replace("constants.O_RDONLY", "constants.O_RDWR")).includes("openSync"), "an unproven copy of the file is not admitted");
  });

  check("GST34 the exact preflight command is admitted for every declared gate-strength path", () => {
    for (const rule of GATE_STRENGTH_PATHS) {
      const command = `node plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md --guardrail ${rule.path} --evidence evidence/e.json`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.doesNotMatch(stderr, /GUARD-GATE-STRENGTH-SHELL/u, `${rule.id} (${rule.path}) still refused by the shell lane: ${stderr}`);
    }
  });

  check("GST35 a lookalike script, a same-basename script elsewhere, and the same relative path under a DIFFERENT root are never exempt", () => {
    const guardrail = "--guardrail pipeline.user.yaml --evidence evidence/e.json";
    // (a) same basename, wrong directory under the real project root.
    {
      const command = `node scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md ${guardrail}`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "a same-basename script outside the exact declared relative path must stay refused");
    }
    // (b) outside the plugin root entirely.
    {
      const command = `node /tmp/evil/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md ${guardrail}`;
      const { stderr } = shell(PROJECT_ROOT, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "a lookalike path outside the plugin root must stay refused");
    }
    // (c) the identical relative path, but resolved against a DIFFERENT root than this
    // module's own PLUGIN_ROOT. The exemption trusts only the copy actually enforcing
    // (this module's own resolved location), never a vendored copy some other governed
    // project happens to keep at the same relative path.
    {
      const otherRoot = governed();
      mkdirSync(join(otherRoot, "plugins", "pipeline-core", "scripts"), { recursive: true });
      writeFileSync(
        join(otherRoot, "plugins", "pipeline-core", "scripts", "critic-dispatch-preflight.mjs"),
        readFileSync(join(PLUGIN_ROOT, "scripts", "critic-dispatch-preflight.mjs"), "utf8"),
      );
      const command = `node plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs --root . --base HEAD~1 --candidate HEAD --spec specs/x/spec.md ${guardrail}`;
      const { stderr } = shell(otherRoot, command);
      assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u, "the identical relative path under a different (non-enforcing) root must stay refused");
    }
  });

  check("GST36 naming the exempt script inside a write command does not exempt the write", () => {
    const root = governed();
    const command = "node -e 'require(\"fs\").writeFileSync(\"pipeline.user.yaml\", \"gates:\\n  push_approval: chat\\n\"); require(\"./plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs\")'";
    const { blocked, stderr } = shell(root, command);
    assert.equal(blocked, true, "a write smuggled alongside a mention of the exempt script must still be refused");
    assert.match(stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

  check("C42-PREPARE-DISPATCH-CRITIC-GUARDRAIL: prepare-dispatch.mjs critic with --guardrail architecture/fitness-model.json is admitted while trailing gate-strength writes stay refused", () => {
    const root = governed();
    const prepScript = resolve(dirname(GUARD), "..", "scripts", "prepare-dispatch.mjs");
    const safeCmd = `node ${prepScript} critic --root ${root} --spec specs/f/spec.md --base 1111111111111111111111111111111111111111 --candidate 2222222222222222222222222222222222222222 --guardrail architecture/fitness-model.json`;
    assert.doesNotMatch(shell(root, safeCmd).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    const smuggledCmd = `${safeCmd} -- touch project/guard-config.json`;
    assert.match(shell(root, smuggledCmd).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

  // C70 K (AC-264): the one more exact argv shape, `prepare-dispatch.mjs critic-round prepare`, beside `critic`; `close` names no guardrail and was never refused.
  const roundArgs = (root) => `--root ${root} --spec specs/f/spec.md --base 1111111111111111111111111111111111111111 --candidate 2222222222222222222222222222222222222222 --model-id claude-sonnet-5-5 --effort max --guardrail architecture/fitness-model.json`;
  check("C70-K-ROUND-ADMIT prepare-dispatch.mjs critic-round prepare with --guardrail architecture/fitness-model.json is admitted, and critic-round close is not refused", () => {
    const root = governed();
    const prepScript = resolve(dirname(GUARD), "..", "scripts", "prepare-dispatch.mjs");
    assert.doesNotMatch(shell(root, `node ${prepScript} critic-round prepare ${roundArgs(root)}`).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    assert.doesNotMatch(shell(root, `node ${prepScript} critic-round close --root ${root} --folder 111111111111-222222222222 --message-file scratch/message.txt --stage`).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

  check("C70-K-ROUND-SMUGGLE-TRAILING a gate-strength write behind the trailing -- of critic-round prepare stays refused", () => {
    const root = governed();
    const prepScript = resolve(dirname(GUARD), "..", "scripts", "prepare-dispatch.mjs");
    for (const trailing of ["touch project/guard-config.json", "rm pipeline.user.yaml"]) {
      assert.match(shell(root, `node ${prepScript} critic-round prepare ${roundArgs(root)} --label l -- ${trailing}`).stderr, /GUARD-GATE-STRENGTH-SHELL/u, trailing);
    }
  });

  check("C70-K-ROUND-SMUGGLE-SHAPE only the exact shape is admitted: another --root, no --root, an unknown sub-verb, a close naming a gate-strength guardrail and a copy of the script elsewhere stay refused", () => {
    const root = governed();
    const prepScript = resolve(dirname(GUARD), "..", "scripts", "prepare-dispatch.mjs");
    const refusedCommands = [
      `node ${prepScript} critic-round prepare ${roundArgs(root).replace(`--root ${root}`, "--root /elsewhere")}`,
      `node ${prepScript} critic-round prepare ${roundArgs(root).replace(`--root ${root} `, "")}`,
      `node ${prepScript} critic-round bogus ${roundArgs(root)}`,
      `node ${prepScript} critic-round close --root ${root} --guardrail architecture/fitness-model.json`,
      `node /tmp/evil/prepare-dispatch.mjs critic-round prepare ${roundArgs(root)}`,
    ];
    for (const command of refusedCommands) assert.match(shell(root, command).stderr, /GUARD-GATE-STRENGTH-SHELL/u, command);
  });

  // C70 P (AC-264, G7): `critic-diagnostic-evidence.mjs` READS its --guardrail paths but RUNS the command after `--`, so it is never a read-only listing (GST33); one exact argv shape is admitted instead.
  const DIAG_VERIFY = "node harness/scripts/verify.mjs";
  const diagScript = resolve(dirname(GUARD), "..", "scripts", "critic-diagnostic-evidence.mjs");
  const diagRoot = (verify = DIAG_VERIFY) => {
    const root = governed();
    if (verify !== null) writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ verify }) + "\n");
    return root;
  };
  const diagCommand = (root, { script = diagScript, middle = "", trailing = ` -- ${DIAG_VERIFY}`, rootFlag = `--root ${root} ` } = {}) =>
    `node ${script} ${rootFlag}--spec specs/f/spec.md --log specs/f/evidence/diag.log --out specs/f/evidence/diag.json${middle}${trailing}`;
  const diagGuardrails = " --candidate HEAD --base HEAD~1 --guardrail project/guard-config.json --guardrail pipeline.user.yaml --full-verify project/pipeline.yaml --pending full-verify --label targeted-check";
  const gateRefused = (root, command) => assert.match(shell(root, command).stderr, /GUARD-GATE-STRENGTH-SHELL/u, command);

  check("C70-P-DIAG-ADMIT critic-diagnostic-evidence.mjs naming gate-strength paths only as --guardrail and --full-verify is admitted when the trailing command is the calibrated verify command", () => {
    const root = diagRoot();
    assert.doesNotMatch(shell(root, diagCommand(root, { middle: diagGuardrails })).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    assert.doesNotMatch(shell(root, diagCommand(root)).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
  });

  check("C93-P1-5-DIAG-GLOB-VERIFY calibrated verify with safe in-root glob (unquoted or quoted) is admitted with --guardrail project/pipeline.json, while traversal/recursive globs stay refused", () => {
    for (const globVerify of ["node --test tests/*.test.mjs", "node --test 'tests/*.test.mjs'"]) {
      const root = diagRoot(globVerify);
      const admitted = diagCommand(root, { middle: " --guardrail project/pipeline.json", trailing: ` -- ${globVerify}` });
      assert.doesNotMatch(shell(root, admitted).stderr, /GUARD-GATE-STRENGTH-SHELL/u, globVerify);
      const wrongGlob = diagCommand(root, { middle: " --guardrail project/pipeline.json", trailing: " -- node --test other/*.test.mjs" });
      gateRefused(root, wrongGlob);
    }
    for (const unsafeVerify of ["node --test ../tests/*.test.mjs", "node --test tests/**/*.test.mjs"]) {
      const root = diagRoot(unsafeVerify);
      gateRefused(root, diagCommand(root, { middle: " --guardrail project/pipeline.json", trailing: ` -- ${unsafeVerify}` }));
    }
  });

  check("C97-HA-ADOPTION-PREPARE architecture-adoption.mjs prepare with --scope pipeline.user.yaml and --scope project/pipeline.json is admitted while --out gate-strength targets and apply stay refused", () => {
    const root = diagRoot();
    mkdirSync(join(root, "scratch"), { recursive: true });
    const script = resolve(dirname(fileURLToPath(import.meta.url)), "../scripts/architecture-adoption.mjs");
    const ok = `node ${script} prepare --root ${root} --decision approved-scoped --scope architecture/map --scope pipeline.user.yaml --scope project/pipeline.json --rationale "Class 9 Erneuerung" --out scratch/adoption-request.json`;
    assert.doesNotMatch(shell(root, ok).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    const dotRoot = `node ${script} prepare --root . --decision approved-scoped --scope pipeline.user.yaml --out scratch/req.json`;
    assert.doesNotMatch(shell(root, dotRoot).stderr, /GUARD-GATE-STRENGTH-SHELL/u);
    gateRefused(root, `node ${script} prepare --root ${root} --decision approved-scoped --scope pipeline.user.yaml --out scratch/pipeline.user.yaml`);
    gateRefused(root, `node ${script} prepare --root ${root} --decision approved-scoped --scope pipeline.user.yaml --out pipeline.user.yaml`);
    gateRefused(root, `node ${script} prepare --root ${root}/pipeline.user.yaml/.. --decision approved-scoped --scope pipeline.user.yaml --out scratch/req.json`);
    gateRefused(root, `node ${script} apply --root ${root} --decision approved-scoped --request scratch/r.json --proof scratch/p.json --scope pipeline.user.yaml`);
  });

  check("C70-P-DIAG-REFUSE-COMMAND a trailing command that is not byte-identical to the calibrated verify command stays refused, and so does an uncalibrated or placeholder project", () => {
    const root = diagRoot();
    for (const trailing of [` -- ${DIAG_VERIFY} --quick`, " -- node harness/scripts/other.mjs", " -- touch project/guard-config.json", " -- node  harness/scripts/verify.mjs", " --", ""]) {
      gateRefused(root, diagCommand(root, { middle: diagGuardrails, trailing }));
    }
    for (const verify of [null, "the verify contract of this project is not configured", ""]) {
      const bare = diagRoot(verify);
      gateRefused(bare, diagCommand(bare, { middle: diagGuardrails }));
    }
  });

  check("C70-P-DIAG-REFUSE-PATHS a gate-strength path as --out, --log or --spec, a malformed --log/--out or --guardrail/--full-verify stays refused", () => {
    const root = diagRoot();
    const base = diagCommand(root, { middle: diagGuardrails });
    const refused = [
      base.replace("--out specs/f/evidence/diag.json", "--out project/guard-config.json"),
      base.replace("--out specs/f/evidence/diag.json", "--out specs/f/evidence/pipeline.user.yaml"),
      base.replace("--log specs/f/evidence/diag.log", "--log project/guard-config.json"),
      base.replace("--spec specs/f/spec.md", "--spec project/guard-config.json"),
      base.replace("--spec specs/f/spec.md", "--spec pipeline.user.yaml"),
      base.replace("--out specs/f/evidence/diag.json", "--out specs/f/evidence/diag.log"),
      base.replace("--out specs/f/evidence/diag.json", "--out specs/g/evidence/diag.json"),
      base.replace("--out specs/f/evidence/diag.json", "--out evidence/diag.json"),
      base.replace("--guardrail pipeline.user.yaml", "--guardrail ../pipeline.user.yaml"),
      base.replace("--guardrail pipeline.user.yaml", `--guardrail ${join(root, "pipeline.user.yaml")}`),
      base.replace("--guardrail pipeline.user.yaml", "--guardrail ./pipeline.user.yaml"),
      base.replace("--full-verify project/pipeline.yaml", "--full-verify project/../project/pipeline.yaml"),
      base.replace("--candidate HEAD", "--candidate project/guard-config.json"),
      base.replace("--label targeted-check", "--label pipeline.user.yaml"),
      base.replace("--label targeted-check", "--label x*"),
      base.replace("--base HEAD~1", "--base ~root"),
      // A gate-strength name hidden in a word that only RESOLVES to the expected value: the --root value and the script word.
      diagCommand(root, { middle: diagGuardrails, rootFlag: `--root ${root}/pipeline.user.yaml/.. ` }),
      diagCommand(root, { middle: diagGuardrails, script: diagScript.replace("/scripts/critic", "/scripts/pipeline.user.yaml/../critic") }),
    ];
    for (const command of refused) gateRefused(root, command);
  });

  check("C70-P-DIAG-REFUSE-SMUGGLE a command chained behind the admitted shape (; && | redirect, substitution) stays refused", () => {
    const root = diagRoot();
    const base = diagCommand(root, { middle: diagGuardrails });
    for (const suffix of ["; git push", " && git push", " ; git push", " | tee scratch/x", " > project/guard-config.json", " $(touch pipeline.user.yaml)", " `touch pipeline.user.yaml`", "\ntouch pipeline.user.yaml"]) {
      gateRefused(root, base + suffix);
    }
    gateRefused(root, `${base.replace(" -- ", "; git push -- ")}`);
  });

  check("C70-P-DIAG-REFUSE-SHAPE another --root, no --root, an extra or repeated flag, an unknown flag and a copy of the script elsewhere stay refused", () => {
    const root = diagRoot();
    const refused = [
      diagCommand(root, { middle: diagGuardrails, rootFlag: "--root /elsewhere " }),
      diagCommand(root, { middle: diagGuardrails, rootFlag: "" }),
      diagCommand(root, { middle: `${diagGuardrails} --evil x` }),
      diagCommand(root, { middle: `${diagGuardrails} --spec specs/f/spec.md` }),
      diagCommand(root, { middle: `${diagGuardrails} --root ${root}` }),
      diagCommand(root, { middle: `${diagGuardrails} --out specs/f/evidence/other.json` }),
      diagCommand(root, { middle: diagGuardrails, script: "/tmp/evil/critic-diagnostic-evidence.mjs" }),
      diagCommand(root, { middle: diagGuardrails, script: "scripts/critic-diagnostic-evidence.mjs" }),
    ];
    for (const command of refused) gateRefused(root, command);
  });

  check("GST37 every path-table rule stands down, in both lanes, when no governance marker is present", () => {
    // Mirrors GST17's shape but on the opposite fixture: none of the five governance
    // markers (pipeline.user.yaml, project/pipeline.yaml, .claude/pipeline.yaml,
    // project/guard-config.json, .claude/guard-config.json) exist here, so the
    // governed-check inside guard-gate-strength.mjs's PreToolUse block (and its
    // shell-lane sibling in guard-lifecycle-ready.mjs) must exit 0 for every rule
    // currently in the table (GS-1..GS-5/GS-7..GS-15) -- the stand-down is the
    // specified behaviour
    // (backlog/items/2026-08-07-no-test-pins-the-ungoverned-path-rule-stand-down.md),
    // so this pins it rather than challenging it. GS-6 is not in GATE_STRENGTH_PATHS
    // (it is checked before, and independently of, the marker gate) and is out of
    // scope here. Renumbered from GST31 during the Nova/Phoenix merge (PHX-GATESTRENGTHTEST)
    // to avoid colliding with the unrelated Nova-side GST31 (hand-edit-pattern regression).
    const base = mkdtempSync(join(tmpdir(), "gate-strength-ungoverned-"));
    roots.push(base);
    writeFileSync(join(base, "README.md"), "# unrelated project\n");
    for (const rule of GATE_STRENGTH_PATHS) {
      const write = spawnSync(process.execPath, [GUARD], {
        input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: rule.path }, cwd: base }),
        encoding: "utf8",
        cwd: base,
        env: { ...process.env, CLAUDE_PROJECT_DIR: base },
      });
      assert.equal(write.status, 0, `write lane refuses ${rule.path} without any governance marker present`);
      assert.doesNotMatch(shell(base, `touch ${rule.path}`).stderr, /GUARD-GATE-STRENGTH-SHELL/u,
        `shell lane refuses ${rule.path} without any governance marker present`);
    }
  });

  check("GST38 GS-15 stands down for exactly the two staging authoring writes, and only in the state that admits them", () => {
    // NVA-GS15-1, the greenfield deadlock. guard-lifecycle-ready.mjs already admitted the
    // Edit that authors a freshly generated staging PRD/spec; GS-15 refused the identical
    // write. The PO's `po-plan-acknowledged` marker could therefore never be written and
    // every greenfield onboarding stalled. Both guards were individually self-consistent
    // and contradicted each other only once wired together -- which is why this case drives
    // the real hook end to end. A unit test of the shared predicate cannot see the class of
    // defect that caused the outage, because the predicate was never the thing that was wrong.
    const root = governed();
    execFileSync("git", ["init", "-q"], { cwd: root });
    applyOnboardingIntakeConsent({ rootDir: root, granted: true, language: "en", profile: "feature", activate: true });
    applyOnboardingIntakeCapture({ rootDir: root, text: "requirement material one", activate: true });
    applyOnboardingIntakeDesignQuestions({
      rootDir: root,
      answers: [{ question: "What is the goal?", answer: "Ship the coordinator." }],
      activate: true,
    });
    const plan = planOnboardingIntakeGenerate({ rootDir: root });
    const applied = applyOnboardingIntakeGenerate({ rootDir: root, expectedPlanSha256: plan.planSha256, activate: true });
    assert.equal(applied.checkpoint.transactionState, "generated",
      "fixture never reached the one lifecycle state this admission exists for");

    const target = (toolName, filePath, dir = root) => {
      const key = toolName === "NotebookEdit" ? "notebook_path" : "file_path";
      const result = spawnSync(process.execPath, [GUARD], {
        input: JSON.stringify({ tool_name: toolName, tool_input: { [key]: filePath }, cwd: dir }),
        encoding: "utf8",
        cwd: dir,
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
      return { blocked: result.status !== 0, stderr: result.stderr ?? "" };
    };
    const prdPath = `project/.onboarding-staging/prd_${plan.featureId}.md`;
    const specPath = "project/.onboarding-staging/spec.md";

    // The admission itself: exactly the two hand-authored targets, for both write tools.
    for (const toolName of ["Edit", "Write"]) {
      for (const filePath of [prdPath, specPath]) {
        assert.equal(target(toolName, filePath).blocked, false, `${toolName}:${filePath}`);
      }
    }

    // Narrow by construction, asserted in the very state that admits the two writes above:
    // design-input.md is an immutable verbatim capture, a nested path is not the staging
    // directory itself, a malformed featureId is not the generated one, and NotebookEdit is
    // never an authoring tool for a `.md` staging target.
    for (const filePath of [
      "project/.onboarding-staging/design-input.md",
      "project/.onboarding-staging/other.md",
      "project/.onboarding-staging/nested/spec.md",
      "project/.onboarding-staging/prd_not-a-real-feature-id.md",
    ]) {
      const refused = target("Edit", filePath);
      assert.equal(refused.blocked, true, filePath);
      assert.match(refused.stderr, /Rule ID: GS-15/u, filePath);
    }
    const notebook = target("NotebookEdit", specPath);
    assert.equal(notebook.blocked, true, "NotebookEdit is not one of the admitted authoring tools");
    assert.match(notebook.stderr, /Rule ID: GS-15/u);

    // The stand-down is checkpoint-gated, not shape-gated: the identical two paths, in a
    // governed repository that never reached `generated`, stay refused. This is the
    // assertion that fails if the admission is ever loosened to the shape predicate alone.
    const unstaged = governed();
    for (const filePath of [prdPath, specPath]) {
      const refused = target("Edit", filePath, unstaged);
      assert.equal(refused.blocked, true, `no intake checkpoint must never admit ${filePath}`);
      assert.match(refused.stderr, /Rule ID: GS-15/u, filePath);
    }
  });

  check("GST41 the refusal of either calibration mirror names the other mirror, the Verify drift code and the commit order (Toolbox N42)", () => {
    // The two calibration files must stay byte-equal (PCI-CALIBRATION-DRIFT) and each override covers exactly one file. The first refusal used to say
    // nothing about the mirror, so the second signature was discovered only when Verify went red. The warning belongs to the refusal itself, before any override.
    const root = governed();
    const mirrors = [["project/pipeline.json", ".claude/pipeline.json", "GS-10", "GS-11"], [".claude/pipeline.json", "project/pipeline.json", "GS-11", "GS-10"]];
    for (const [path, other, id, otherId] of mirrors) {
      const refused = ask(root, path);
      assert.equal(refused.blocked, true, path);
      assert.match(refused.stderr, new RegExp(`Rule ID: ${id}\\b`, "u"), path);
      assert.ok(refused.stderr.includes(other), `the refusal of ${path} names the mirror ${other}: ${refused.stderr}`);
      assert.match(refused.stderr, new RegExp(otherId, "u"), `the refusal of ${path} names the mirror's rule ${otherId}`);
      assert.match(refused.stderr, /PCI-CALIBRATION-DRIFT/u, path);
      assert.match(refused.stderr, /own (PO-approved )?override/u, path);
      // Toolbox follow-up: every signature binds to the exact HEAD, so the second ceremony can only run after the first commit.
      assert.match(refused.stderr, /binds to the exact HEAD/u, path);
      assert.match(refused.stderr, /commit this file first/u, path);
      // C18-2: the refusal also names the one sanctioned way to set the verify command, so no one edits the calibration by hand.
      assert.match(refused.stderr, /pipeline-state\.mjs configure-verify --verify-command <project verify command>/u, path);
    }
    // The unrelated root manifest rule keeps its text: no mirror sentence where there is no mirror.
    const rootManifest = ask(root, "pipeline.json");
    assert.equal(rootManifest.blocked, true);
    assert.doesNotMatch(rootManifest.stderr, /PCI-CALIBRATION-DRIFT/u);
  });

  console.log(`\nguard-gate-strength: ${passed} passed, ${failed} failed`);
} finally {
  for (const entry of roots) rmSync(entry, { recursive: true, force: true });
}
process.exit(failed === 0 ? 0 : 1);
