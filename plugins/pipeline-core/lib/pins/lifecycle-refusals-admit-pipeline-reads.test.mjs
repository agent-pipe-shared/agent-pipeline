// SPDX-License-Identifier: SUL-1.0
// Pin: C72b G1 (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged). The 070_15 greenfield runs showed three groups of toil:
//  (1) a GUARD-LIFECYCLE-NOT-READY refusal that named the inspection but not the command, and a transport (Codex, Antigravity) that dropped the one line naming it;
//  (2) read-only Pipeline work refused before the bootstrap bind (`npm ls`, `which`, `git -C <root> config user.name`);
//  (3) a read-only Pipeline script refused in draft as "an inline script outside the project" (`browser-evidence-preflight.mjs`, `pipeline-state.mjs <verb> --help`).
// Every case admits by exact shape; every neighbour (write, other root, other script, non-help form of a writing script) stays refused.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import nodeTest from "node:test";
import { registerTestCaseCompletion } from "../test-case-completion.mjs";
import { blocked } from "../guard/denial-route.mjs";
import { CONTROLLING_NON_READY_STATUSES, PLUGIN_ROOT } from "../guard/constants.mjs";
import { evaluateLifecycleReadyGuard } from "../guard/evaluate.mjs";
import { PIPELINE_STATE_HELP_VERBS, isSanctionedLifecycleCommand } from "../guard/command-catalogue.mjs";
import { BROWSER_EVIDENCE_CLASSES } from "../../scripts/browser-evidence-preflight.mjs";
import { PIPELINE_STATE_COMMANDS } from "../../scripts/pipeline-state-c34-1.mjs";
import { ProjectOnboardingReadyError } from "../project-onboarding-ready-gate.mjs";
import { lifecycleNotReadyRecovery } from "../human-guard-override-c34-3-core.mjs";
import { SESSION_CAPABILITY_FAILURE_PHASES } from "../codex-onboarding-capabilities.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scripts = join(here, "..", "..", "scripts");
const owned = join(here, "..", "..", "..", "..", "scratch", "agent-out", "c72b-g1-pins");
const references = join(PLUGIN_ROOT, "skills", "pipeline-start", "references");
const EXACT = "Exact form: node <plugin-root>/scripts/project-onboarding-v3.mjs inspect --root <project root> --intent session";
const cases = [];
function test(name, run) { cases.push({ id: `G1C${String(cases.length + 1).padStart(3, "0")}`, name, run }); }

// The project fixture is the synthetic one the K152/G7 pins use: a draft feature with an unapproved plan, and readiness stubbed to a typed non-ready status.
function fixture(status) {
  mkdirSync(owned, { recursive: true });
  const base = mkdtempSync(join(owned, "fixture-"));
  const project = join(base, "project"), home = join(base, "home"), common = join(base, "common");
  for (const dir of [join(project, ".claude"), join(project, "specs", "g1"), home, common]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(project, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  writeFileSync(join(project, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "g1", planPath: "specs/g1/prd.md", phase: "design" }, planApproved: false }));
  writeFileSync(join(project, "specs", "g1", "prd.md"), "synthetic fixture input\n");
  writeFileSync(join(project, "package.json"), "{}\n");
  const dependencies = {
    projectDir: project, homedirFn: () => home, resolveGitCommonDirFn: () => common,
    observeGovernanceScopeFn: () => ({ requiresEnforcement: true }),
    resolveRebaseAuthorityFn: () => null,
    inspectProjectOnboardingV3Fn: () => ({ status: "ready", lifecycleStatus: status }),
    requireProjectOnboardingReadyFn: () => { throw new ProjectOnboardingReadyError("PORG-NOT-READY", "synthetic", { intent: "session", lifecycleStatus: status }); },
    consumeHumanGuardOverrideFn: () => ({ status: "absent" }),
    recordHumanGuardDenialFn: () => ({ status: "unavailable" }),
    readHumanApprovalModeFn: () => ({ mode: "signature" }),
  };
  return {
    project,
    run(command) { return evaluateLifecycleReadyGuard({ tool_name: "Bash", cwd: project, tool_input: { command } }, dependencies); },
    cleanup() { rmSync(base, { recursive: true, force: true }); },
  };
}
function withFixture(status, body) {
  const fx = fixture(status);
  try { return body(fx); } finally { fx.cleanup(); }
}
const admits = (fx, command) => assert.deepEqual(fx.run(command), { exitCode: 0, stderr: "" }, command);
const refuses = (fx, command, code) => {
  const result = fx.run(command);
  assert.equal(result.exitCode, 2, command);
  if (code) assert.match(result.stderr, code, command);
  return result;
};

// ---- (1) the next command (C16) ----------------------------------------------------------------------------------------------------------------------------------
const lastLine = (stderr) => stderr.trimEnd().split("\n").at(-1);
const lifecycleTexts = () => [
  ...[...CONTROLLING_NON_READY_STATUSES].map((status) => [status, blocked("GUARD-LIFECYCLE-NOT-READY", status)]),
  ["no typed status", blocked("GUARD-LIFECYCLE-NOT-READY", null)],
  ["invalid observation", blocked("GUARD-LIFECYCLE-NOT-READY", null, [], "", null, null, null, true)],
  ...SESSION_CAPABILITY_FAILURE_PHASES.map((phase) => [`session-capability-unavailable/${phase}`, blocked("GUARD-LIFECYCLE-NOT-READY", "session-capability-unavailable", [], "", null, null, null, false, true, phase)]),
  ["runtime-initialization-required with its observed action", blocked("GUARD-LIFECYCLE-NOT-READY", "runtime-initialization-required", [], "", null, null, "Next onboarding action (run exactly this): node /x/project-onboarding-v3.mjs plan-runtime --root /p")],
  ["bootstrap-binding-required with its next command", blocked("GUARD-LIFECYCLE-NOT-READY", "bootstrap-binding-required", [], "", null, null, "Next command (read-only, run exactly this, from the project root): node /x/project-onboarding-v3.mjs inspect --root \"$PWD\" --intent session")],
  ["restart-required with a near-miss hint", blocked("GUARD-LIFECYCLE-NOT-READY", "restart-required", [], "", null, null, "This write's basename matches the one resume-hint input this gate admits during a restart.")],
];

test("C16: every GUARD-LIFECYCLE-NOT-READY branch ends with the exact form of the next command", () => {
  const texts = lifecycleTexts();
  assert.ok(texts.length >= 20, "the corpus covers every controlling status and every untyped branch");
  for (const [label, verdictOfBranch] of texts) {
    assert.equal(verdictOfBranch.exitCode, 2, label);
    assert.match(verdictOfBranch.stderr, /GUARD-LIFECYCLE-NOT-READY/u, label);
    assert.equal(lastLine(verdictOfBranch.stderr), EXACT, `${label}: ${verdictOfBranch.stderr}`);
    assert.equal(verdictOfBranch.stderr.split(EXACT).length - 1, 1, `${label}: the line is printed once`);
  }
});

test("C16: the transport to Codex and Antigravity carries the same exact form line for every branch, within its bounds", () => {
  for (const [label, verdictOfBranch] of lifecycleTexts()) {
    const recovery = lifecycleNotReadyRecovery([{ guard: "guard-lifecycle-ready.mjs", reason: verdictOfBranch.stderr }]);
    assert.ok(recovery !== null, label);
    assert.ok(recovery.recoveryGuidance.includes(EXACT), `${label}: ${JSON.stringify(recovery.recoveryGuidance)}`);
    assert.ok(recovery.recoveryGuidance.length <= 4, label);
    assert.ok(Buffer.byteLength(recovery.recoveryGuidance.join("\n"), "utf8") <= 2048, label);
  }
  // The dynamic runtime-initialization action stays carried next to it; a hint that is not fixed guidance is still not transported.
  const runtime = lifecycleTexts().find(([label]) => label === "runtime-initialization-required with its observed action")[1];
  const carried = lifecycleNotReadyRecovery([{ guard: "guard-lifecycle-ready.mjs", reason: runtime.stderr }]).recoveryGuidance;
  assert.ok(carried.some((line) => line.startsWith("Next onboarding action (run exactly this): ")), JSON.stringify(carried));
  const nearMiss = lifecycleTexts().find(([label]) => label === "restart-required with a near-miss hint")[1];
  assert.ok(!lifecycleNotReadyRecovery([{ guard: "guard-lifecycle-ready.mjs", reason: nearMiss.stderr }]).recoveryGuidance.some((line) => line.includes("near")), "no free text is transported");
  assert.ok(!lifecycleNotReadyRecovery([{ guard: "guard-lifecycle-ready.mjs", reason: "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY: Pipeline session readiness is partial.\nExact form: rm -rf /\n" }]).recoveryGuidance.includes("Exact form: rm -rf /"), "an exact form line other than the fixed one is never transported");
});

// ---- (2) read-only work before the bind ---------------------------------------------------------------------------------------------------------------------------
const PRE_BIND = ["bootstrap-binding-required", "intake-required", "draft"];

test("npm ls, npm list and npm view are admitted before the bind in their read-only forms", () => {
  for (const status of PRE_BIND) {
    withFixture(status, (fx) => {
      for (const command of ["npm ls", "npm list", "npm ls --json", "npm ls --depth=0", "npm ls --all", "npm list --depth=1 --json", "npm view left-pad version", "npm view @scope/pkg@1.2.3 dist.tarball", "npm view left-pad --json"]) admits(fx, command);
    });
  }
});

test("npm stays refused before the bind for every write, install, other flag, path executable and composed form", () => {
  withFixture("bootstrap-binding-required", (fx) => {
    for (const command of ["npm install", "npm i left-pad", "npm ls install", "npm ls --prefix /tmp", "npm ls --userconfig scratch/x", "npm ls --registry http://x.example", "npm view left-pad --registry http://x.example",
      "npm exec left-pad", "npm view left-pad exec", "npm init -y", "npm run build", "npm ls $(id)", "npm ls `id`", "npm ls ../x", "npm ls -g", "./node_modules/.bin/npm ls", "node_modules/.bin/npm ls", "npx left-pad", "npm", "npm view", "npm ls > scratch/out", "npm ls; npm install"]) {
      refuses(fx, command);
    }
  });
});

test("which is admitted before the bind for plain tool names, and for nothing else", () => {
  for (const status of PRE_BIND) {
    withFixture(status, (fx) => {
      for (const command of ["which node", "which sha256sum", "which git rg", "which python3"]) admits(fx, command);
    });
  }
  withFixture("bootstrap-binding-required", (fx) => {
    for (const command of ["which", "which -a node", "which ./node", "which ../node", "which /usr/bin/node", "which $(id)", "which node > scratch/out", "which a b c d e f g h i j k l m n o p q"]) refuses(fx, command);
  });
});

test("sha256sum of a project file is admitted before the bind in the plain and the absolute spelling; a file outside the root or a flag is not", () => {
  withFixture("bootstrap-binding-required", (fx) => {
    admits(fx, "sha256sum package.json");
    admits(fx, `sha256sum ${join(fx.project, "package.json")}`);
    for (const command of ["sha256sum ../outside.txt", "sha256sum /etc/hostname", "sha256sum -c package.json", "sha256sum package.json > scratch/out"]) refuses(fx, command);
  });
});

test("git -C <project root> config user.name|user.email is admitted exactly like the plain form, at the bootstrap binding status only", () => {
  withFixture("bootstrap-binding-required", (fx) => {
    for (const key of ["user.name", "user.email"]) {
      admits(fx, `git config ${key} "Pipeline Author"`);
      admits(fx, `git -C ${fx.project} config ${key} "Pipeline Author"`);
      admits(fx, `git -C ${fx.project} config ${key} 'Pipeline Author'`);
      admits(fx, `git -C ${fx.project} config ${key} author@example.invalid`);
      // The read-back `--get` spelling is a read every status admits, with or without -C; the bare key without a value stays refused in both spellings (guard-lifecycle-ready.test.mjs pins the plain one).
      admits(fx, `git config --get ${key}`);
      admits(fx, `git -C ${fx.project} config --get ${key}`);
      refuses(fx, `git config ${key}`, /GUARD-LIFECYCLE-NOT-READY/u);
      refuses(fx, `git -C ${fx.project} config ${key}`, /GUARD-LIFECYCLE-NOT-READY/u);
    }
    for (const command of [`git -C ${fx.project}/specs config user.name "A"`, "git -C /tmp config user.name \"A\"", "git -C . config user.name \"A\"", `git -C ${fx.project} config user.signingkey abc`, `git -C ${fx.project} config --global user.name "A"`,
      `git -C ${fx.project} config user.name "A" "B"`, `git -C ${fx.project} config user.name "$(id)"`, `git -C ${fx.project} config --unset user.name`,`git -C ${fx.project} commit -m x`, `git -C ${fx.project} -C /tmp config user.name "A"`, `git -c core.hooksPath=/x -C ${fx.project} config user.name "A"`]) {
      refuses(fx, command, /GUARD-/u);
    }
  });
  for (const status of ["restart-required", "draft", "intake-required"]) {
    withFixture(status, (fx) => {
      refuses(fx, `git config user.name "A"`, /GUARD-LIFECYCLE-NOT-READY/u);
      refuses(fx, `git -C ${fx.project} config user.name "A"`, /GUARD-/u);
    });
  }
});

test("a read of the Pipeline's own skill and reference files stays admitted before the bind, in the spellings an agent uses", () => {
  const ref = join(references, "happy-path.md"), other = join(references, "kickoff-design.md");
  for (const status of PRE_BIND) {
    withFixture(status, (fx) => {
      for (const command of [`cat ${ref}`, `cat ${ref} ${other}`, `head -n 40 ${ref}`, `cat ${ref} | head -50`, `cat ${join(PLUGIN_ROOT, "skills", "pipeline-start", "SKILL.md")}`, `ls ${references}`, `rg -n bootstrap ${references}`, `sed -n 1,40p ${ref}`]) admits(fx, command);
    });
  }
});

// ---- (3) read-only Pipeline scripts in draft ---------------------------------------------------------------------------------------------------------------------
const preflight = join(scripts, "browser-evidence-preflight.mjs");
const pipelineState = join(scripts, "pipeline-state.mjs");

test("browser-evidence-preflight is admitted in draft in exactly its read-only argv shapes", () => {
  withFixture("draft", (fx) => {
    for (const tail of [`--root ${fx.project}`, `--root ${fx.project} --required-evidence browser-e2e`, `--root ${fx.project} --required-evidence offline-behaviour --fallback-evidence static`, "--required-evidence static", ""]) {
      admits(fx, `node ${preflight} ${tail}`.trim());
      assert.equal(isSanctionedLifecycleCommand(`node ${preflight} ${tail}`.trim(), fx.project), true, tail);
    }
    for (const tail of [`--root ${fx.project}/other`, "--root /tmp", `--root ${fx.project} --root ${fx.project}`, `--root ${fx.project} --required-evidence`, `--root ${fx.project} --required-evidence bogus`,
      `--root ${fx.project} --fallback-evidence browser-e2e-ish`, `--root ${fx.project} --out scratch/x`, `--root ${fx.project} extra`, `--root=${fx.project}`, `--root ${fx.project} --required-evidence static --required-evidence static`, "--root"]) {
      refuses(fx, `node ${preflight} ${tail}`.trim(), /GUARD-DEVPLAN-SHELL/u);
      assert.equal(isSanctionedLifecycleCommand(`node ${preflight} ${tail}`.trim(), fx.project), false, tail);
    }
    refuses(fx, `node ${join(owned, "browser-evidence-preflight.mjs")} --root ${fx.project}`, /GUARD-DEVPLAN-SHELL/u);
    refuses(fx, `node ${join(scripts, "browser-evidence-preflight-extra.mjs")} --root ${fx.project}`, /GUARD-DEVPLAN-SHELL/u);
  });
});

test("pipeline-state.mjs <verb> --help is admitted in draft (it prints usage and never runs the verb); every other shape is not", () => {
  withFixture("draft", (fx) => {
    for (const verb of ["configure-verify", "approve-push", "set-phase", "set-feature", "prepare-seal"]) {
      admits(fx, `node ${pipelineState} ${verb} --help`);
      admits(fx, `node ${pipelineState} ${verb} -h`);
    }
    for (const tail of ["rebind-approval --help", "configure-verify --help --apply", "configure-verify --apply --help", "configure-verify", "configure-verify --root /tmp", "--help configure-verify", "Configure-Verify --help", "configure-verify;--help",
      "../x --help", "configure-verify --help=1", "configure-verify -h --help", "configure-verify --helpx"]) {
      refuses(fx, `node ${pipelineState} ${tail}`, /GUARD-/u);
    }
  });
});

test("the two closed lists the catalogue restates equal what the scripts themselves accept (no drift, no verb that runs)", () => {
  mkdirSync(owned, { recursive: true });
  for (const evidenceClass of BROWSER_EVIDENCE_CLASSES) assert.equal(isSanctionedLifecycleCommand(`node ${preflight} --required-evidence ${evidenceClass}`, owned), true, evidenceClass);
  assert.equal(BROWSER_EVIDENCE_CLASSES.length, 3, "a class added to the script must be added to the catalogue's closed class list on purpose");
  const known = new Set([...PIPELINE_STATE_COMMANDS, "configure-verify"]);
  mkdirSync(owned, { recursive: true });
  const empty = mkdtempSync(join(owned, "help-"));
  try {
    for (const verb of PIPELINE_STATE_HELP_VERBS) {
      assert.ok(known.has(verb) && verb !== "rebind-approval", `${verb} is a verb the script's help branch answers`);
      const run = spawnSync(process.execPath, [pipelineState, verb, "--help"], { cwd: empty, encoding: "utf8", timeout: 30000, env: { ...process.env, CLAUDE_PROJECT_DIR: empty } });
      assert.equal(run.status, 0, `${verb}: ${run.stderr}`);
      assert.match(run.stdout, /never runs the command/u, verb);
      assert.deepEqual(readdirSync(empty), [], `${verb}: --help wrote nothing`);
    }
  } finally { rmSync(empty, { recursive: true, force: true }); }
  // The same in a real repository, where configure-verify and the writing verbs would meet their session-authority and continuity boundaries if the usage branch did not return first: nothing in the work tree or .git changes.
  const repo = mkdtempSync(join(owned, "help-git-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", repo], { encoding: "utf8" }).status, 0);
    const snapshot = () => `${spawnSync("git", ["-C", repo, "status", "--porcelain", "--ignored", "-uall"], { encoding: "utf8" }).stdout}\n${JSON.stringify(readdirSync(join(repo, ".git"), { recursive: true }).sort())}`;
    const before = snapshot();
    for (const verb of ["configure-verify", "approve-push", "close-feature", "set-phase", "present-plan", "prepare-seal"]) {
      const run = spawnSync(process.execPath, [pipelineState, verb, "-h"], { cwd: repo, encoding: "utf8", timeout: 30000, env: { ...process.env, CLAUDE_PROJECT_DIR: repo } });
      assert.equal(run.status, 0, `${verb}: ${run.stderr}`);
      assert.match(run.stdout, /never runs the command/u, verb);
    }
    assert.equal(snapshot(), before, "--help in a git repository changed neither the work tree nor .git");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("a script that remains refused in draft is named as the cause, not called an inline script outside the project", () => {
  withFixture("draft", (fx) => {
    const unlisted = refuses(fx, `node ${join(scripts, "configure-verify.mjs")} --help`, /GUARD-DEVPLAN-SHELL/u);
    assert.match(unlisted.stderr, /configure-verify\.mjs/u, unlisted.stderr);
    assert.doesNotMatch(unlisted.stderr, /inline code or a script outside this project/u, unlisted.stderr);
    const writing = refuses(fx, `node ${pipelineState} configure-verify --apply`, /GUARD-DEVPLAN-SHELL/u);
    assert.match(writing.stderr, /pipeline-state\.mjs/u, writing.stderr);
    assert.doesNotMatch(writing.stderr, /inline code or a script outside this project/u, writing.stderr);
    // A script that is not the Pipeline's keeps the old wording.
    const foreign = refuses(fx, `node ${join(owned, "elsewhere.mjs")}`, /GUARD-DEVPLAN-SHELL/u);
    assert.match(foreign.stderr, /inline code or a script outside this project/u, foreign.stderr);
  });
});

nodeTest.after(() => rmSync(owned, { recursive: true, force: true }));
registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
