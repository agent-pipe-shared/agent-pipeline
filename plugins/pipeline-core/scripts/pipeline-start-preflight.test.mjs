#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { assessWindowsAuthorityReadiness } from "../lib/windows-authority-readiness.mjs";
import { validateRulesetSource } from "../lib/ruleset-source.mjs";
import { snapshotPhysicalPluginRoot } from "../lib/public-core-observation.mjs";
import { startSessionDescriptor } from "../lib/worktree-lifecycle.mjs";
import { observeGovernanceScope as observeRealGovernanceScope } from "../lib/governance-scope.mjs";
import { applyInstall } from "./pre-push-hook-install.mjs";
import {
  installedPipelineIdentity, installedPipelineVersion, observePipelineStartPreflight,
  observeDutyNotRuntimeLive,
  normalBootstrapPayloadReceipt, pipelineStartPreflightExitCode, freshnessHostActionForPreflight, SCHEMA,
  STATUS_SCOPE, CONCURRENT_SESSION_WARNING_SCHEMA, resolveActiveRunner, resolveCodexAttestationSourceForPreflight,
  resolvePluginManifestVersion, observeCodexRegistryContentBinding, observeAgyStartHintField,
} from "./pipeline-start-preflight.mjs";
// K139-MP04-READBACK: namespace import so a missing export fails ONE case with a typed message
// instead of making the whole file fail to link.
import * as preflightModule from "./pipeline-start-preflight.mjs";
import { formatOnboardingRerunCommand } from "./project-onboarding-v3.mjs";
import { BOOTSTRAP_PAYLOAD_MAX_BYTES } from "../lib/bootstrap-payload-budget.mjs";
import { inspectEffectiveArchitectureDecisions } from "../lib/architecture-effective-decisions.mjs";
// NVA-K-DRIVERREACH: `ProjectOnboardingReadyError` to inject a readiness denial exactly like
// the readiness guard's own test suite does (guard-lifecycle-ready.test.mjs's `deny()`), and
// `isSanctionedLifecycleCommand` -- the SAME real admission function that guard enforces at
// runtime, imported straight from the module that owns it -- so the property test below
// cannot pass merely by restating a string both sides happen to agree on.
import {
  PROJECT_ONBOARDING_CONTROLLING_NON_READY_STATUSES,
  ProjectOnboardingReadyError,
} from "../lib/project-onboarding-ready-gate.mjs";
import { isSanctionedLifecycleCommand } from "../hooks/guard-lifecycle-ready.mjs";

// TR-J (T45): platform-native fixture roots. The production code requires `resolve(root) === root`
// and compares roots by their resolved form, so a hard-coded POSIX root such as "/projects/current"
// is refused on win32 (it resolves to a drive-qualified path). `resolve` is the identity on a POSIX
// host and adds the drive on win32, so each constant is byte-identical to the former literal on
// POSIX and a valid native root on win32. Fixtures and the assertions that echo them use the SAME
// constant; no expectation is weakened.
const ROOT_CURRENT = resolve("/projects/current");
const ROOT_WSL = resolve("/projects/wsl");
const ROOT_MINE = resolve("/projects/mine");
const ROOT_OTHER = resolve("/projects/other");
const ROOT_THIRD = resolve("/projects/third");
const ROOT_NOT_A_REPOSITORY = resolve("/projects/does-not-exist-as-a-repository");
const ROOT_REPO = resolve("/repo");
// TR-J-T2b: the same rule for the registry fixture's local marketplace, its cache, the Antigravity
// manifest root and the Codex attestation checkout. Each is used on both sides of its assertion.
const ROOT_LOCAL_MARKETPLACE = resolve("/local/agent-pipeline");
const ROOT_CACHE_MARKETPLACE = resolve("/cache/agent-pipeline");
const ROOT_PLUGIN = resolve("/plugins/pipeline-core");
const ROOT_PROJECT = resolve("/project");

// TR-J-T2b: a symlink needs a privilege some hosts withhold (EPERM on Windows without it). The
// attempt itself is the probe: the case is skipped, with this typed reason, only when symlinkSync
// throws EPERM. Any other error is rethrown, and there is no platform check.
// Typed skip for the owner-runtime warning cases (PHX-WP-AAC01-MULTISESSION). The session owner's
// start identity comes from `localProcessStartIdentity` in lib/worktree-lifecycle.mjs, which reads
// /proc and is Linux-only: off Linux every freshly registered descriptor carries a null
// ownerRuntime, so a LIVE other session can never be observed. Tracked defect (not a test fault):
// backlog item 2026-10-09-concurrent-session-warning-never-fires-on-native-windows.
const OWNER_RUNTIME_LINUX_ONLY_SKIP_REASON = "OWNER-RUNTIME-LINUX-ONLY: localProcessStartIdentity reads /proc and is Linux-only, so off Linux a registered session descriptor has a null ownerRuntime and cannot be observed live or reused (backlog 2026-10-09-concurrent-session-warning-never-fires-on-native-windows)";
const SYMLINK_EPERM_SKIP_REASON ="SYMLINK-EPERM: symlinkSync was refused with EPERM on this host; the assertions that need the symlink were not run";
function symlinkOrSkip(t, target, linkPath, type) {
  try {
    symlinkSync(target, linkPath, type);
    return true;
  } catch (error) {
    if (error?.code !== "EPERM") throw error;
    t.skip(SYMLINK_EPERM_SKIP_REASON);
    return false;
  }
}

const manifest = JSON.stringify({ version: "0.4.5+test" });
const pluginList = (
  version = "0.4.5+test",
  sourceType = "git",
  marketplaceName = "agent-pipeline",
) => () => JSON.stringify({
  installed: [{
    pluginId: `pipeline-core@${marketplaceName}`,
    name: "pipeline-core",
    marketplaceName,
    version,
    installed: true,
    enabled: true,
    source: {
      source: "local",
      path: sourceType === "local"
        ? join(ROOT_LOCAL_MARKETPLACE, "plugins", "pipeline-core")
        : join(ROOT_CACHE_MARKETPLACE, "plugins", "pipeline-core"),
    },
    marketplaceSource: sourceType === "local"
      ? { sourceType: "local", source: ROOT_LOCAL_MARKETPLACE }
      : { sourceType: "git", source: "https://github.com/agent-pipe-shared/agent-pipeline.git" },
  }],
  available: [],
});

const claudeManifest = JSON.stringify({ version: "0.5.2+claude.test" });
const claudePluginList = (
  version = "0.5.2+claude.test",
  id = "pipeline-core@agent-pipeline-local",
) => () => JSON.stringify([{
  id,
  version,
  scope: "local",
  enabled: true,
  installPath: "/cache/claude/plugins/cache/agent-pipeline-local/pipeline-core",
  installedAt: "2026-08-05T21:06:31.445Z",
  lastUpdated: "2026-08-05T21:06:31.445Z",
  projectPath: ROOT_CURRENT,
}]);
const claudeKnownMarketplaces = (
  marketplaceName = "agent-pipeline-local",
  path = ROOT_REPO,
) => () => JSON.stringify({
  [marketplaceName]: {
    source: { source: "directory", path },
    installLocation: path,
    lastUpdated: "2026-08-05T21:05:40.967Z",
  },
});

// SETUPSTATUS-1: `status` says "ready" about ONE question. Leaving that question implicit
// is half of the reported contradiction -- a human read `ready` as "setup is complete"
// while the SessionStart setup-check reported pipeline.user.yaml missing, both correct.
// The scope declaration is what makes the two statements reconcilable by construction
// (setup-check.mjs's `reconcileSetupObservation` refuses an undeclared scope outright).
test("preflight declares what its status ranges over, in every status", () => {
  const cwd = ROOT_CURRENT;
  // Routed through preflight() (hermetic observe default), not raw
  // observePipelineStartPreflight: this test is about status/statusScope
  // logic, not about the origin/content attestation, so it must not depend
  // on this checkout's live git state (see the "Deterministic, hermetic
  // default" comment below for the same rationale applied file-wide).
  const ready = preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd });
  const refresh = preflight({
    env: {}, pluginList: pluginList("0.4.4+test"), read: () => manifest, cwd,
  });
  const unavailable = preflight({
    env: {}, pluginList: pluginList(), read: () => { throw new Error("manifest unreadable"); }, cwd,
  });
  assert.equal(ready.status, "ready");
  assert.equal(refresh.status, "plugin-refresh-required");
  assert.equal(unavailable.status, "plugin-identity-unavailable");
  for (const result of [ready, refresh, unavailable]) {
    assert.equal(result.statusScope, STATUS_SCOPE);
    assert.equal(result.statusScope, "plugin-distribution-identity-and-mandatory-local-hooks");
  }
  // Structural proof that the two readiness sources are disjoint: the preflight never
  // observes project personalization, so its `ready` can never be an answer about it.
  assert.ok(!JSON.stringify(ready).includes("pipeline.user.yaml"));
});

test("preflight gates mandatory local hooks and keeps pre-push advisory", () => {
  const cwd = ROOT_CURRENT;
  const provisioning = (preCommit, commitMsg, prePush = "decline") => ({
    schema: "pipeline.clone-provisioning-report.v1", status: "provisioning-required", checks: [
      { id: "pre-commit-hook", status: preCommit },
      { id: "commit-msg-hook", status: commitMsg },
      { id: "pre-push-hook", status: prePush },
    ],
  });
  const required = preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd, checkCloneProvisioningFn: () => provisioning("install", "install") });
  assert.equal(required.status, "hook-provisioning-required");
  assert.equal(required.nextAction.argv[0], join(required.pluginRoot, "scripts", "clone-hook-readiness.mjs"));
  assert.equal(required.nextAction.requiresConfirmation, true);
  const blocked = preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd, checkCloneProvisioningFn: () => provisioning("foreign-owner", "current") });
  assert.equal(blocked.status, "hook-provisioning-blocked");
  assert.equal(blocked.nextAction, null);
  const optionalPush = preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd, checkCloneProvisioningFn: () => provisioning("current", "current", "decline") });
  assert.equal(optionalPush.status, "ready");
});

// Deterministic, hermetic default for the new origin/content attestation
// dependency (design: bootstrap-origin-allowlist-and-codex-wsl-freshness.md
// §A.2/§A.3) -- mirrors `readyObservation`/`baseDependencies` in
// private-overlay-activation.test.mjs, this file's own sibling that already
// injects the same `observePublicCoreIdentity`/`observeCodexPublicCoreIdentity`
// shape rather than letting a test hit the real filesystem/Git. Every
// pre-existing test below is about the version/installed-identity logic, not
// about this new attestation, so it is defaulted to "ready" and only
// overridden by the tests that specifically exercise the new attestation.
function readyObservation() {
  return {
    schema: "pipeline.public-core-observation.v1",
    status: "ready",
    candidate: {
      repository: "https://github.com/agent-pipe-shared/agent-pipeline.git",
      branch: "main",
      commit: "a".repeat(40),
      tree: "b".repeat(40),
    },
    plugin: {
      name: "pipeline-core",
      version: "0.4.5+test",
      manifestSha256: "c".repeat(64),
      contentSha256: "d".repeat(64),
    },
  };
}
// Hermetic stand-in for the real `checkCloneProvisioning(cwd)` (the default of the
// `checkCloneProvisioningFn` seam): all three clone hooks report `current`. Cases
// that call `observePipelineStartPreflight` directly (not through `preflight()`
// below, which injects an equivalent report by default) pass it explicitly so
// their `ready` assertions never depend on which hooks this machine's checkout
// happens to have installed or whether they are stale.
function readyCloneProvisioning() {
  return {
    schema: "pipeline.clone-provisioning-report.v1", status: "ready", checks: [
      { id: "pre-commit-hook", status: "current" },
      { id: "commit-msg-hook", status: "current" },
      { id: "pre-push-hook", status: "current" },
    ],
  };
}
function preflight(options) {
  return observePipelineStartPreflight({
    checkCloneProvisioningFn: () => ({ schema: "pipeline.clone-provisioning-report.v1", status: "ready", checks: [
      { id: "pre-commit-hook", status: "current" }, { id: "commit-msg-hook", status: "current" },
    ] }),
    observeGovernanceScopeFn: ({ rootDir }) => ({ schema: "pipeline.governance-scope.v1", state: "active", root: rootDir, scopeKey: "a".repeat(64), repositoryKind: "git", provenance: { kind: "isolated-unit-capability", refs: [] }, diagnostics: [], requiresEnforcement: true, hintAllowed: false }),
    observeAntigravityLoadedTopologyFn: ({ loadedPluginRoot }) => ({ schema: "pipeline.antigravity-loaded-topology.v1", status: "current", loadedKind: "direct", loadedPluginRoot, executingGuardAssurance: "not-established-by-topology" }),

    observe: readyObservation,
    inspectEffectiveArchitectureDecisionsFn: () => ({
      schema: "pipeline.architecture-effective-decisions.v1", area: "project",
      status: "advisory", code: "ARCH-DECISION-EFFECTIVE-LEGACY-WARNING",
      projectionSha256: "a".repeat(64), decisions: [], activeExceptions: [],
      findings: [{ code: "legacy-decision-without-sidecar", path: "docs/adr/legacy.md" }],
    }),
    // Hermetic stand-in for the real onboarding gate (the default of the
    // `requireProjectOnboardingReadyFn` seam). Without it the real gate runs
    // against the live checkout and, for runner codex, answers
    // `runtime-attestation-required`, which turns the refresh-advisory cases
    // into onboarding-action cases. It sits BEFORE `...options`, so a case that
    // asserts onboarding behaviour still overrides it with its own fn.
    requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }),
    ...options,
  });
}
function assertGuidedOnboardingAction(result, root, runner) {
  assert.deepEqual(result.nextAction, {
    kind: "command",
    executable: "node",
    argv: [join(result.pluginRoot, "scripts", "onboarding-init.mjs"), "--root", root, "--runner", runner],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: result.executionBoundary,
    expected: { schema: "pipeline.onboarding-init.v1" },
  });
}

test('Windows authority refusal closes bootstrap before requester and Verify with all path-class causes', () => {
  const causes = [
    { pathClass: 'project', reason: 'WIN-AUTH-ANCESTOR-MUTATION', nextAction: { kind: 'operator-review', mutation: false } },
    { pathClass: 'plugin', reason: 'WIN-AUTH-ANCESTOR-OWNER', nextAction: { kind: 'operator-review', mutation: false } },
    { pathClass: 'private', reason: 'WIN-AUTH-DACL', nextAction: { kind: 'operator-review', mutation: false } },
  ];
  let calls = 0;
  const result = preflight({ cwd: ROOT_CURRENT, windowsAuthorityPlatform: 'win32',
    assessWindowsAuthorityReadinessFn(input) {
      calls += 1;
      assert.equal(input.projectRoot, ROOT_CURRENT);
      return { schema: 'pipeline.windows-authority-readiness.v1', status: 'unavailable', causes };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'windows-authority-unavailable');
  assert.equal(pipelineStartPreflightExitCode(result), 2);
  assert.deepEqual(result.windowsAuthorityReadiness.causes, causes);
  assert.deepEqual(result.nextAction, { kind: 'operator-review', mutation: false, requiresConfirmation: false, causes });
});

test('Windows custody refusal also closes a pending hook action until reinspection', () => {
  const causes = [{ pathClass: 'project', reason: 'WIN-AUTH-ANCESTOR-MUTATION',
    nextAction: { kind: 'operator-review', mutation: false } }];
  const result = preflight({ cwd: ROOT_CURRENT, windowsAuthorityPlatform: 'win32',
    checkCloneProvisioningFn: () => ({ schema: 'pipeline.clone-provisioning-report.v1', status: 'provisioning-required', checks: [
      { id: 'pre-commit-hook', status: 'install' }, { id: 'commit-msg-hook', status: 'install' },
      { id: 'pre-push-hook', status: 'decline' },
    ] }),
    assessWindowsAuthorityReadinessFn: () => ({ schema: 'pipeline.windows-authority-readiness.v1', status: 'unavailable', causes }),
  });
  assert.equal(result.status, 'windows-authority-unavailable');
  assert.equal(result.nextAction.mutation, false);
  assert.deepEqual(result.nextAction.causes, causes);
});

test('D168-S7b a private-state root cause with its icacls repairPreview reaches nextAction.causes unchanged', () => {
  const folder = 'D:\\work\\repo\\project';
  const readiness = assessWindowsAuthorityReadiness({
    projectRoot: 'D:\\work\\repo', pluginRoot: 'C:\\Users\\owner\\plugins\\pipeline-core', privateRoot: 'D:\\work\\repo\\.git\\agent-pipeline',
    exists: () => true,
    probe: () => { const nativeFacts = 'seam'; return { nativeFacts, nativeFactsSha256: createHash('sha256').update(nativeFacts).digest('hex'), helperSha256: 'a'.repeat(64), committed: false }; },
    assessPrivateRoot: path => ({ status: 'insecure', reason: 'inherited grant', rootPath: path }),
  });
  const cause = readiness.causes.find(row => row.reason === 'WIN-AUTH-PRIVATE-ROOT');
  assert.ok(cause, 'the readiness assessor must produce the private-state cause');
  assert.equal(cause.nextAction.repairPreview.folder, folder);
  const result = preflight({ cwd: ROOT_CURRENT, windowsAuthorityPlatform: 'win32', assessWindowsAuthorityReadinessFn: () => readiness });
  assert.equal(result.status, 'windows-authority-unavailable');
  assert.deepEqual(result.nextAction.causes, readiness.causes);
  assert.deepEqual(result.nextAction.causes.find(row => row.reason === 'WIN-AUTH-PRIVATE-ROOT').nextAction.repairPreview, cause.nextAction.repairPreview);
});

test('trusted Windows custody leaves bootstrap ready', () => {
  const result = preflight({ env: {}, cwd: ROOT_CURRENT, windowsAuthorityPlatform: 'win32',
    pluginList: pluginList(), read: () => manifest,
    assessWindowsAuthorityReadinessFn: () => ({ schema: 'pipeline.windows-authority-readiness.v1', status: 'ready', causes: [] }),
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.windowsAuthorityReadiness.status, 'ready');
});

test('malformed Windows observation cannot silently mark bootstrap ready', () => {
  const result = preflight({ cwd: ROOT_CURRENT, windowsAuthorityPlatform: 'win32',
    assessWindowsAuthorityReadinessFn: () => ({ schema: 'pipeline.windows-authority-readiness.v1', status: 'ready', causes: [{ reason: 'WIN-AUTH-DACL' }] }),
  });
  assert.equal(result.status, 'windows-authority-unavailable');
  assert.equal(result.windowsAuthorityReadiness.causes[0].reason, 'WIN-AUTH-OBSERVATION-UNAVAILABLE');
});
function assertRefreshAdvisory(result) {
  assert.deepEqual(result.nextAction, {
    kind: "advisory",
    executable: null,
    argv: [],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: result.executionBoundary,
    expected: { schema: "pipeline.plugin-refresh-advisory.v1" },
  });
}

test("all three runner bootstraps expose the same nonblocking decision digest", () => {
  const expected = "b".repeat(64);
  const inspect = ({ rootDir, area }) => {
    assert.equal(rootDir, ROOT_CURRENT);
    assert.equal(area, "project");
    return {
      schema: "pipeline.architecture-effective-decisions.v1", area,
      status: "advisory", code: "ARCH-DECISION-EFFECTIVE-LEGACY-WARNING",
      projectionSha256: expected,
      decisions: [{ id: "ADR-1", digest: "c".repeat(64), scope: "project", path: "docs/adr/0001.md" }],
      activeExceptions: [],
      findings: [{ code: "legacy-decision-without-sidecar", path: "docs/adr/old.md" }],
    };
  };
  for (const env of [{ CLAUDECODE: "1" }, { CODEX_SESSION_ID: "codex-session" }, { ANTIGRAVITY_AGENT: "1" }]) {
    const result = preflight({ env, pluginList: pluginList(), read: () => manifest,
      cwd: ROOT_CURRENT, inspectEffectiveArchitectureDecisionsFn: inspect });
    assert.equal(result.effectiveDecisions.projectionSha256, expected);
    assert.equal(result.effectiveDecisions.decisionCount, 1);
    assert.equal(result.effectiveDecisions.taskScopeResolved, false);
    // The capability table is a pointer on every runner, never the table itself, and the named script ships.
    assert.deepEqual(result.runnerCapabilities, { schema: "pipeline.runner-capabilities.v1", read: "scripts/runner-capabilities.mjs" });
    assert.ok(existsSync(new URL(`../${result.runnerCapabilities.read}`, import.meta.url)), "the pointed-at capability reader must ship");
    assert.notEqual(result.status, "architecture-decision-blocked",
      "a legacy warning cannot turn bootstrap into an implementation gate");
  }
  const malformed = preflight({ env: { CODEX_SESSION_ID: "codex-session" },
    pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
    inspectEffectiveArchitectureDecisionsFn: () => ({ status: "ready", projectionSha256: expected }) });
  assert.equal(malformed.effectiveDecisions.status, "unavailable");
  assert.equal(malformed.effectiveDecisions.projectionSha256, null);
});

test("AC19 source parity uses the same physical decision projection for fresh runner bootstrap invocations", async (t) => {
  // Production accepts a structurally valid decision only when a retained, approved
  // design-architecture aggregate lists it (inspectEffectiveArchitectureDecisions ->
  // readEffectiveDesignArchitectureAuthority). A bare ADR plus sidecar is therefore advisory
  // ("decision-adoption-unverified"), never "ready". This fixture is the genuine route that
  // architecture-prospective-materialization.test.mjs (APM001/APM012) already uses: a signed,
  // approved aggregate design package whose decision is materialised and retained by the real
  // `materialize-architecture` action. The examiner is unchanged: the real inspector, no
  // structural-only stand-in. The fixture is imported on demand so its heavy module graph
  // (lifecycle state, governance, PO gate) is not loaded for the rest of this suite.
  const { makeAggregateFixture, must, ddb } = await import("../lib/architecture-prospective-materialization.fixture.mjs");
  const fixture = makeAggregateFixture();
  const root = fixture.dir;
  t.after(() => {
    // The fixture keeps its audit logs in a per-process parent under scratch/; remove it with
    // the fixture so nothing is left behind (restore-before-yield).
    const parent = dirname(root);
    rmSync(root, { recursive: true, force: true });
    if (basename(parent).startsWith("architecture-prospective-method-")) rmSync(parent, { recursive: true, force: true });
  });
  must(fixture, ["materialize-architecture"]);
  const authority = ddb.readEffectiveDesignArchitectureAuthority({ rootDir: root });
  assert.equal(authority.ok, true, `SETUP retained approved aggregate authority: ${JSON.stringify(authority)}`);
  assert.equal(authority.decisions.length, 1, "SETUP the approved aggregate lists exactly the one shared project decision");

  const invocations = [
    ["claude", { CLAUDECODE: "1" }],
    ["codex", { CODEX_SESSION_ID: "fresh-codex-session" }],
    ["antigravity", { ANTIGRAVITY_AGENT: "1" }],
  ].map(([runner, env]) => {
    const result = preflight({ env, pluginList: pluginList(), read: () => manifest, cwd: root,
      inspectEffectiveArchitectureDecisionsFn: inspectEffectiveArchitectureDecisions });
    assert.equal(resolveActiveRunner({ env }), runner);
    assert.equal(result.effectiveDecisions.area, "project");
    assert.equal(result.effectiveDecisions.status, "ready");
    assert.equal(result.effectiveDecisions.decisionCount, 1);
    assert.equal(result.effectiveDecisions.taskScopeResolved, false);
    return result.effectiveDecisions;
  });

  assert.deepEqual(invocations[1], invocations[0]);
  assert.deepEqual(invocations[2], invocations[0]);
});

test("preflight reports exact identity and no-handoff without secret fields", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    cwd,
  });
  assert.deepEqual(Object.keys(result).sort(), [
    "architectureOrientation", "bootstrapPayload", "cloneProvisioning", "concurrentSessionWarning", "effectiveDecisions", "executionBoundary", "handoff", "installedPluginAttestation",
    "installedSource", "installedVersion", "mandatoryHookReadiness", "nextAction", "pluginRoot", "rulesetSource", "runnerCapabilities", "schema", "status", "statusScope",
    "version",
  ]);
  assert.equal(result.schema, SCHEMA);
  assert.equal(result.statusScope, STATUS_SCOPE);
  assert.equal(result.status, "ready");
  assert.equal(result.concurrentSessionWarning, null);
  assert.equal(result.version, "0.4.5+test");
  assert.equal(result.installedVersion, "0.4.5+test");
  assert.equal(result.installedSource, "remote");
  assert.equal(result.installedPluginAttestation.status, "not-required");
  assert.equal(result.executionBoundary, "default");
  assert.equal(result.handoff, "none");
  assert.deepEqual(result.effectiveDecisions, {
    schema: "pipeline.architecture-decision-bootstrap-observation.v1",
    area: "project", status: "advisory", code: "ARCH-DECISION-EFFECTIVE-LEGACY-WARNING",
    projectionSha256: "a".repeat(64), decisionCount: 0, findingCount: 1,
    taskScopeResolved: false,
  });
  assert.ok(result.cloneProvisioning);
  assert.equal(result.cloneProvisioning.schema, "pipeline.clone-provisioning-report.v1");
  assert.equal(result.bootstrapPayload.schema, "pipeline.bootstrap-payload-receipt.v1");
  assert.equal(result.bootstrapPayload.mode, "normal");
  assert.deepEqual(result.bootstrapPayload.retainedChecks, [
    "lifecycle", "authority", "calibration", "handover", "verify", "continuation", "architecture",
  ]);
  assert.equal(result.bootstrapPayload.originalMeasurement.withinBudget, true);
  assert.match(result.bootstrapPayload.originalMeasurement.digestSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(result.nextAction, {
    kind: "command",
    executable: "node",
    argv: [
      join(result.pluginRoot, "scripts", "project-onboarding-v3.mjs"),
      "inspect",
      "--root",
      cwd,
      "--intent",
      "bootstrap",
      "--runner",
      "codex",
    ],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: {
      schema: "pipeline.project-onboarding.v4",
    },
  });
});

test("normal bootstrap surfaces brownfield architecture adoption as a read-only actionable proposal without changing readiness", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd,
    requireProjectOnboardingReadyFn() { return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }; },
    observeArchitectureAdoptionOrientationFn: () => ({
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "adoption-required",
      root: cwd,
      adoption: { state: "adoption-required", scope: null, decisionRef: null, coverageClass: "unavailable", confidence: "estimated" },
      physicalMap: { greenfieldScaffold: false, status: "not-classified" },
      guidance: "review proposal",
    }),
  });
  assert.equal(result.status, "ready", "plugin identity status remains narrowly scoped");
  assert.equal(result.architectureOrientation.status, "adoption-required");
  assert.deepEqual(result.architectureOrientation.nextAction, {
    kind: "command",
    executable: "node",
    argv: [
      join(result.pluginRoot, "scripts", "architecture-adoption.mjs"), "propose", "--root", cwd, "--json",
    ],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: { schema: "pipeline.adoption-proposal.v1" },
  });
});

// CGF-08 (AC-108): the bootstrap orientation prints the one architecture projection from stored observations only (no boundary run, no clock),
// so two bootstrap envelopes stay byte-identical (AC-245); without a stored blocking result the gate is typed and claims nothing.
test("CGF-08 the normal bootstrap orientation carries the architecture projection: typed no-blocking-result, stored observations only, byte-stable", () => {
  const cwd = ROOT_CURRENT;
  const run = () => preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd,
    requireProjectOnboardingReadyFn() { return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }; },
  });
  const first = run();
  const projection = first.architectureOrientation.architectureProjection;
  assert.equal(projection?.schema, "pipeline.architecture-projection.v1");
  assert.deepEqual([projection.gate.verdict, projection.gate.effect, projection.gate.observedAt, projection.reportOnly], ["no-blocking-result", "blocking", null, null]);
  assert.equal(JSON.stringify(first.architectureOrientation), JSON.stringify(run().architectureOrientation));
});

test("a durable deferral with a missing physical map retains its decision and offers a read-only map-first proposal", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd,
    requireProjectOnboardingReadyFn() { return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }; },
    observeArchitectureAdoptionOrientationFn: () => ({
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "decision-recorded",
      root: cwd,
      adoption: { state: "deferred-valid-until-review", scope: ["src/"], decisionRef: "po-architecture-17", coverageClass: "excepted", confidence: "measured" },
      physicalMap: { greenfieldScaffold: false, status: "missing" },
      guidance: "preserve the decision and materialize the map",
    }),
  });
  assert.equal(result.status, "ready");
  assert.equal(result.architectureOrientation.adoption.decisionRef, "po-architecture-17");
  assert.deepEqual(result.architectureOrientation.nextAction, {
    kind: "command",
    executable: "node",
    argv: [join(result.pluginRoot, "scripts", "architecture-adoption.mjs"), "propose", "--root", cwd, "--json"],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: { schema: "pipeline.adoption-proposal.v1" },
  });
});

test("a durable decision with a present physical map does not repeatedly propose adoption", () => {
  const result = preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
    requireProjectOnboardingReadyFn() { return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }; },
    observeArchitectureAdoptionOrientationFn: () => ({
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "decision-recorded",
      root: ROOT_CURRENT,
      adoption: { state: "deferred-valid-until-review", scope: ["src/"], decisionRef: "po-architecture-17", coverageClass: "excepted", confidence: "measured" },
      physicalMap: { greenfieldScaffold: false, status: "present-unvalidated" },
      guidance: "verify at implementation boundary",
    }),
  });
  assert.equal(result.status, "ready");
  assert.equal(result.architectureOrientation.nextAction, null);
});

test("normal bootstrap reports a real greenfield scaffold as design-pending rather than falsely adopted", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd,
    observeArchitectureAdoptionOrientationFn: () => ({
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "design-pending",
      root: cwd,
      adoption: { state: "adoption-required", scope: null, decisionRef: null, coverageClass: "unavailable", confidence: "estimated" },
      physicalMap: { greenfieldScaffold: true, status: "design-pending" },
      guidance: "complete initial design",
    }),
  });
  assert.equal(result.architectureOrientation.status, "design-pending");
  assert.equal(result.architectureOrientation.nextAction.kind, "advisory");
  assert.equal(result.architectureOrientation.nextAction.mutation, false);
});

test("D162 S4: a migration-required orientation offers the read-only propose action and leaves readiness unchanged", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {}, pluginList: pluginList(), read: () => manifest, cwd,
    requireProjectOnboardingReadyFn() { return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }; },
    observeArchitectureAdoptionOrientationFn: () => ({
      schema: "pipeline.architecture-adoption-orientation.v1",
      status: "migration-required",
      root: cwd,
      adoption: { state: "deferred", scope: null, decisionRef: "po-deferral-3", coverageClass: "unavailable", confidence: "estimated" },
      physicalMap: { greenfieldScaffold: false, status: "missing" },
      guidance: "migrate",
    }),
  });
  assert.equal(result.status, "ready", "orientation never gates bootstrap");
  assert.equal(result.architectureOrientation.status, "migration-required");
  assert.deepEqual(result.architectureOrientation.nextAction, {
    kind: "command",
    executable: "node",
    argv: [join(result.pluginRoot, "scripts", "architecture-adoption.mjs"), "propose", "--root", cwd, "--json"],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: { schema: "pipeline.adoption-proposal.v1" },
  });
});

// Architecture orientation is carried by the one normal preflight envelope,
// not by a runner-specific prose hint.  Re-entering an existing project must
// therefore preserve the same non-mutating Brownfield proposal for every
// supported session carrier.  The two passes model a first SessionStart and a
// later resume: preflight has no event-specific escape hatch, so either pass
// becoming different would strand one entry route without the proposal.
test("Brownfield architecture orientation is identical and actionable on fresh entry and resume for Claude, Codex, and Antigravity", () => {
  const cwd = ROOT_CURRENT;
  const orientation = {
    schema: "pipeline.architecture-adoption-orientation.v1",
    status: "adoption-required",
    root: cwd,
    adoption: { state: "adoption-required", scope: null, decisionRef: null, coverageClass: "unavailable", confidence: "estimated" },
    physicalMap: { greenfieldScaffold: false, status: "not-classified" },
    guidance: "Review the staged read-only adoption proposal with the PO before implementation.",
  };
  const runners = [
    { name: "codex", env: { CODEX_SESSION_ID: "codex-entry" }, list: pluginList() },
    { name: "claude", env: { CLAUDECODE: "1" }, list: claudePluginList("0.4.5+test") },
    {
      name: "antigravity",
      env: { ANTIGRAVITY_AGENT: "1" },
      list: pluginList(),
      antigravity: () => ({
        schema: "pipeline.antigravity-hard-enforcement-observation.v1",
        observed: true,
        freshWindowMs: 1,
        warning: null,
      }),
    },
  ];
  const proposals = [];
  for (const entry of ["fresh", "resume"]) {
    for (const runner of runners) {
      let observedCalls = 0;
      assert.equal(resolveActiveRunner({ env: runner.env }), runner.name);
      const result = preflight({
        env: { ...runner.env, PIPELINE_TEST_ENTRY: entry },
        pluginList: runner.list,
        read: () => manifest,
        cwd,
        observeAntigravityHardEnforcementFn: runner.antigravity,
        requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }),
        observeArchitectureAdoptionOrientationFn: ({ rootDir }) => {
          observedCalls += 1;
          assert.equal(rootDir, cwd);
          return orientation;
        },
      });
      assert.equal(observedCalls, 1, `${runner.name}/${entry}: orientation is read exactly once from the normal entry envelope`);
      // Runner distribution checks may legitimately differ (the Antigravity
      // adapter has its own enforcement attestation), but an unresolved
      // architecture estate must never become a bootstrap status. It is an
      // orientation plus a later implementation-boundary concern.
      assert.ok(["ready", "plugin-refresh-required"].includes(result.status), `${runner.name}/${entry}: ${result.status}`);
      assert.equal(result.architectureOrientation.status, "adoption-required");
      assert.equal(result.architectureOrientation.nextAction.mutation, false);
      assert.equal(result.architectureOrientation.nextAction.requiresConfirmation, false);
      assert.deepEqual(result.architectureOrientation.nextAction.expected, { schema: "pipeline.adoption-proposal.v1" });
      proposals.push(result.architectureOrientation.nextAction);
    }
  }
  for (const proposal of proposals.slice(1)) assert.deepEqual(proposal, proposals[0]);
});

test("all three runner entry routes retain a valid deferral while proposing a missing map on fresh entry and resume", () => {
  const cwd = ROOT_CURRENT;
  const orientation = {
    schema: "pipeline.architecture-adoption-orientation.v1",
    status: "decision-recorded",
    root: cwd,
    adoption: { state: "deferred-valid-until-review", scope: ["src/"], decisionRef: "po-architecture-17", coverageClass: "excepted", confidence: "measured" },
    physicalMap: { greenfieldScaffold: false, status: "missing" },
    guidance: "Preserve the decision and materialize the map before implementation.",
  };
  const runners = [
    { name: "codex", env: { CODEX_SESSION_ID: "codex-entry" }, list: pluginList() },
    { name: "claude", env: { CLAUDECODE: "1" }, list: claudePluginList("0.4.5+test") },
    { name: "antigravity", env: { ANTIGRAVITY_AGENT: "1" }, list: pluginList(), antigravity: () => ({
      schema: "pipeline.antigravity-hard-enforcement-observation.v1", observed: true, freshWindowMs: 1, warning: null,
    }) },
  ];
  const proposals = [];
  for (const entry of ["fresh", "resume"]) {
    for (const runner of runners) {
      let observedCalls = 0;
      assert.equal(resolveActiveRunner({ env: runner.env }), runner.name);
      const result = preflight({
        env: { ...runner.env, PIPELINE_TEST_ENTRY: entry }, pluginList: runner.list,
        read: () => manifest, cwd, observeAntigravityHardEnforcementFn: runner.antigravity,
        requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }),
        observeArchitectureAdoptionOrientationFn: ({ rootDir }) => {
          observedCalls += 1;
          assert.equal(rootDir, cwd);
          return orientation;
        },
      });
      assert.equal(observedCalls, 1, `${runner.name}/${entry}: decision readback must happen once`);
      assert.ok(["ready", "plugin-refresh-required"].includes(result.status), `${runner.name}/${entry}: ${result.status}`);
      assert.equal(result.architectureOrientation.adoption.decisionRef, "po-architecture-17");
      assert.equal(result.architectureOrientation.nextAction.kind, "command");
      assert.equal(result.architectureOrientation.nextAction.mutation, false);
      assert.equal(result.architectureOrientation.nextAction.requiresConfirmation, false);
      assert.deepEqual(result.architectureOrientation.nextAction.expected, { schema: "pipeline.adoption-proposal.v1" });
      proposals.push(result.architectureOrientation.nextAction);
    }
  }
  for (const proposal of proposals.slice(1)) assert.deepEqual(proposal, proposals[0]);
});

// NVA-K-DRIVERREACH (backlog: 2026-08-28-the-guided-driver-is-neither-discoverable-nor-
// runnable.md). Before this dispatch the bootstrap's own `nextAction` named the bare
// `inspect` for a not-yet-onboarded project too -- the one place the pipeline-start skill
// already instructs an agent to execute the returned action verbatim, and therefore the one
// place discovery of the driver actually had to happen. `requireProjectOnboardingReadyFn` is
// injected here exactly like the readiness guard's own test suite injects a denial
// (guard-lifecycle-ready.test.mjs's `deny()`), never a real filesystem/git observation.
function commandFromNextAction(action) {
  const word = (value) => (/^[A-Za-z0-9_.:=-]+$/u.test(value) ? value : `'${value}'`);
  return [action.executable, ...action.argv].map(word).join(" ");
}

test("NVA-K-DRIVERREACH: a not-ready project's nextAction names the guided driver, in its exact admitted shape", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    cwd,
    requireProjectOnboardingReadyFn() {
      throw new ProjectOnboardingReadyError(
        "PORG-NOT-READY",
        "raw lifecycle message",
        { intent: "bootstrap", lifecycleStatus: "kickoff-required" },
      );
    },
  });
  assert.equal(result.status, "ready");
  assert.deepEqual(result.nextAction, {
    kind: "command",
    executable: "node",
    argv: [
      join(result.pluginRoot, "scripts", "onboarding-init.mjs"),
      "--root",
      cwd,
      "--runner",
      "codex",
    ],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: {
      schema: "pipeline.onboarding-init.v1",
    },
  });
});

test("a soft plugin refresh still exposes the not-ready project's onboarding action", () => {
  const result = preflight({
    env: {}, pluginList: pluginList("0.4.5+new"), read: () => manifest,
    cwd: ROOT_CURRENT,
    requireProjectOnboardingReadyFn() {
      throw new ProjectOnboardingReadyError("PORG-NOT-READY", "onboarding pending", {
        intent: "bootstrap", lifecycleStatus: "intake-required",
      });
    },
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(result.nextAction.kind, "command");
  assert.equal(result.nextAction.argv[0], join(result.pluginRoot, "scripts", "onboarding-init.mjs"));
  assert.equal(result.nextAction.expected.schema, "pipeline.onboarding-init.v1");
});
// AC-245 / P1-1 (role-dependent preflight). A Goldfish or Critic reads the same preflight but is never
// handed an Elephant/Coordinator action (onboarding, hook provisioning/refresh, attestation setup). The
// observed `status` stays the diagnosis; only the executable parts are withheld, and `roleScope` names
// what was withheld. The Elephant envelope is unchanged (no `roleScope` key).
function executableActionPaths(value, path = "$", found = []) {
  if (Array.isArray(value)) { value.forEach((entry, index) => executableActionPaths(entry, `${path}[${index}]`, found)); return found; }
  if (value === null || typeof value !== "object") return found;
  for (const [key, entry] of Object.entries(value)) {
    const here = `${path}.${key}`;
    if (key === "executable" && typeof entry === "string") found.push(here);
    else if (["setupAction", "installCommand", "terminalTemplate", "repairAction"].includes(key) && entry !== null && entry !== undefined) found.push(here);
    else executableActionPaths(entry, here, found);
  }
  return found;
}
const notOnboarded = () => {
  throw new ProjectOnboardingReadyError("PORG-NOT-READY", "raw lifecycle message", { intent: "bootstrap", lifecycleStatus: "kickoff-required" });
};

test("AC-245 P1-1: a Goldfish or Critic never receives the onboarding action; the Elephant still does", () => {
  for (const [label, requireProjectOnboardingReadyFn] of [["not-onboarded", notOnboarded], ["ready", undefined]]) {
    const run = (role) => preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
      ...(requireProjectOnboardingReadyFn ? { requireProjectOnboardingReadyFn } : {}), ...(role ? { role } : {}) });
    const elephant = run(undefined);
    assert.equal(elephant.status, "ready", label);
    assert.equal(elephant.nextAction.kind, "command", `${label}: the Elephant keeps its action`);
    assert.equal("roleScope" in elephant, false, `${label}: the Elephant envelope has no roleScope`);
    assert.deepEqual(run("elephant").nextAction, elephant.nextAction, label);
    for (const role of ["goldfish", "critic"]) {
      const scoped = run(role);
      assert.equal(scoped.status, "ready", `${label}/${role}: status is still the observed diagnosis`);
      assert.equal(scoped.nextAction, null, `${label}/${role}`);
      assert.deepEqual(executableActionPaths(scoped), [], `${label}/${role}: no executable action anywhere in the envelope`);
      assert.equal(scoped.roleScope.schema, "pipeline.preflight-role-scope.v1");
      assert.equal(scoped.roleScope.role, role);
      assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("nextAction"), `${label}/${role}`);
    }
  }
});

test("AC-245 P1-1: hook provisioning is not an action for a Goldfish or Critic, its repair text is not carried", () => {
  const checks = (state) => [
    { id: "pre-commit-hook", status: state, repairAction: "node plugins/pipeline-core/scripts/pre-commit-hook-install.mjs --install" },
    { id: "commit-msg-hook", status: state, repairAction: "node plugins/pipeline-core/scripts/commit-msg-hook-install.mjs --install" },
    { id: "pre-push-hook", status: "decline", repairAction: null },
  ];
  const run = (role) => preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
    checkCloneProvisioningFn: () => ({ schema: "pipeline.clone-provisioning-report.v1", status: "provisioning-required", checks: checks("install") }),
    ...(role ? { role } : {}) });
  const elephant = run(undefined);
  assert.equal(elephant.status, "hook-provisioning-required");
  assert.equal(elephant.nextAction.requiresConfirmation, true, "the Elephant keeps the provisioning action");
  assert.ok(elephant.cloneProvisioning.checks.some((entry) => typeof entry.repairAction === "string"));
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(role);
    assert.equal(scoped.status, "hook-provisioning-required", `${role}: the diagnosis stays visible`);
    assert.equal(scoped.nextAction, null, role);
    assert.deepEqual(executableActionPaths(scoped), [], `${role}: no repair text or executable action`);
    assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("nextAction"), role);
  }
});

test("AC-245 P1-1: the attestation setup action is not carried to a Goldfish or Critic", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-role-attest-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const installedRoot = join(base, "cache", "pipeline-core", "0.4.5-test");
  const marketplaceRoot = join(base, "marketplace");
  const registrySourcePluginRoot = join(marketplaceRoot, "plugins", "pipeline-core");
  mkdirSync(join(installedRoot, "scripts"), { recursive: true });
  mkdirSync(registrySourcePluginRoot, { recursive: true });
  const scriptUrl = pathToFileURL(join(installedRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const localPluginList = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
    version: "0.4.5+test", installed: true, enabled: true,
    source: { source: "local", path: registrySourcePluginRoot },
    marketplaceSource: { sourceType: "local", source: marketplaceRoot },
  }], available: [] });
  const run = (role) => preflight({ env: {}, pluginList: localPluginList, read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => ({ schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"] }),
    resolveCodexAttestationSourceFn: () => ({ status: "registry-source", sourcePluginRoot: null, reasonCodes: [] }),
    ...(role ? { role } : {}) });
  const elephant = run(undefined);
  assert.equal(elephant.status, "plugin-attestation-required");
  assert.equal(elephant.nextAction.kind, "host-postinstall", "the Elephant keeps the attestation setup action");
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(role);
    assert.equal(scoped.status, "plugin-attestation-required", `${role}: the diagnosis stays visible`);
    assert.equal(scoped.installedPluginAttestation.reasonCodes[0], "IPA-HOST-LOCATOR-UNAVAILABLE", role);
    assert.equal(scoped.nextAction, null, role);
    assert.equal("setupAction" in scoped.installedPluginAttestation, false, role);
    assert.deepEqual(executableActionPaths(scoped), [], role);
    assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("installedPluginAttestation.setupAction"), role);
  }
});

test("AC-245 P1-1: a Goldfish or Critic preflight names the declared host boundary for admitted test commands", () => {
  const run = (role, env) => preflight({ env, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT, role });
  for (const role of ["goldfish", "critic"]) {
    assert.deepEqual(run(role, {}).roleScope.testCommands, { executionBoundary: "default", route: "default" }, role);
    const wsl = run(role, { WSL_DISTRO_NAME: "Ubuntu" });
    assert.equal(wsl.executionBoundary, "host-authorized-wsl", `${role}: Codex under WSL declares the host boundary`);
    assert.deepEqual(wsl.roleScope.testCommands, { executionBoundary: "host-authorized-wsl", route: "host-boundary-from-first-call" }, role);
  }
});

test("AC-245 P1-1: the Elephant envelope is byte-identical; a scoped envelope differs only by roleScope and the withheld actions", () => {
  const run = (role) => preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT, ...(role ? { role } : {}) });
  const elephant = run(undefined);
  for (const other of ["elephant", "coordinator"]) {
    assert.equal(JSON.stringify(run(other)), JSON.stringify(elephant), `role ${other} is not scoped`);
  }
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(role);
    assert.deepEqual(Object.keys(scoped).filter((key) => key !== "roleScope"), Object.keys(elephant), `${role}: same key set plus roleScope`);
    for (const key of ["schema", "status", "statusScope", "version", "pluginRoot", "executionBoundary", "rulesetSource", "effectiveDecisions", "bootstrapPayload"]) {
      assert.deepEqual(scoped[key], elephant[key], `${role}: ${key} is unchanged`);
    }
  }
});

test("AC-245 P1-1: a non-executable advisory nextAction stays for a Goldfish or Critic", () => {
  const run = (role) => preflight({ env: {}, pluginList: pluginList("0.4.5+new"), read: () => manifest, cwd: ROOT_CURRENT, ...(role ? { role } : {}) });
  const elephant = run(undefined);
  assert.equal(elephant.status, "plugin-refresh-required");
  assert.equal(elephant.nextAction.kind, "advisory");
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(role);
    assert.deepEqual(scoped.nextAction, elephant.nextAction, `${role}: the advisory is not an executable action`);
    assert.equal(scoped.roleScope.coordinatorActionsWithheld.includes("nextAction"), false, role);
  }
});

test("AC-245 P1-1: the pre-push installCommand is withheld from a Goldfish or Critic, its diagnosis stays", () => {
  const observation = {
    schema: "pipeline.pre-push-hook-observation.v1", state: "installed-but-stale", code: "HOOK-SNAPSHOT-STALE", installed: false,
    detail: "the pipeline-owned hook is intact but bound to an older plugin distribution; run the installer update",
    installCommand: { kind: "command", executable: "node", argv: ["scripts/pre-push-hook-install.mjs", "--install"], cwd: ROOT_CURRENT, mutation: true, requiresConfirmation: false },
  };
  const run = (role) => preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
    observePrePushHookInstallationFn: () => observation, ...(role ? { role } : {}) });
  const elephant = run(undefined);
  assert.deepEqual(elephant.prePushHook.installCommand, observation.installCommand, "the Elephant keeps the installer command");
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(role);
    assert.equal(scoped.prePushHook.installCommand, null, role);
    assert.equal(scoped.prePushHook.state, "installed-but-stale", `${role}: the state stays visible`);
    assert.equal(scoped.prePushHook.code, "HOOK-SNAPSHOT-STALE", role);
    assert.deepEqual(executableActionPaths(scoped), [], role);
    assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("prePushHook.installCommand"), role);
  }
});

test("AC-245 P1-1: the executable architecture proposal is withheld from a Goldfish or Critic; an advisory orientation stays", () => {
  const orientationOf = (status, physicalStatus) => ({
    schema: "pipeline.architecture-adoption-orientation.v1", status, root: ROOT_CURRENT,
    adoption: { state: "deferred-valid-until-review", scope: ["src/"], decisionRef: "po-architecture-17", coverageClass: "excepted", confidence: "measured" },
    physicalMap: { greenfieldScaffold: false, status: physicalStatus },
    guidance: "Preserve the decision and materialize the map before implementation.",
  });
  const run = (orientation, role) => preflight({ env: {}, pluginList: pluginList(), read: () => manifest, cwd: ROOT_CURRENT,
    observeArchitectureAdoptionOrientationFn: () => orientation, ...(role ? { role } : {}) });
  const missingMap = orientationOf("decision-recorded", "missing");
  assert.equal(run(missingMap, undefined).architectureOrientation.nextAction.kind, "command", "the Elephant keeps the proposal command");
  for (const role of ["goldfish", "critic"]) {
    const scoped = run(missingMap, role);
    assert.equal(scoped.architectureOrientation.nextAction, null, role);
    assert.equal(scoped.architectureOrientation.adoption.decisionRef, "po-architecture-17", `${role}: the decision readback stays`);
    assert.equal(scoped.architectureOrientation.physicalMap.status, "missing", `${role}: the diagnosis stays`);
    assert.deepEqual(executableActionPaths(scoped), [], role);
    assert.ok(scoped.roleScope.coordinatorActionsWithheld.includes("architectureOrientation.nextAction"), role);
    const advisory = run(orientationOf("design-pending", "present-unvalidated"), role);
    assert.equal(advisory.architectureOrientation.nextAction.kind, "advisory", `${role}: an advisory orientation action is not executable`);
    assert.equal(advisory.roleScope.coordinatorActionsWithheld.includes("architectureOrientation.nextAction"), false, role);
  }
});

test("NVA-K-DRIVERREACH: an already-ready project's nextAction stays the pre-existing inspect action, unchanged", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    cwd,
    requireProjectOnboardingReadyFn() {
      return { schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" };
    },
  });
  assert.deepEqual(result.nextAction, {
    kind: "command",
    executable: "node",
    argv: [
      join(result.pluginRoot, "scripts", "project-onboarding-v3.mjs"),
      "inspect",
      "--root",
      cwd,
      "--intent",
      "bootstrap",
      "--runner",
      "codex",
    ],
    mutation: false,
    requiresConfirmation: false,
    executionBoundary: "default",
    expected: {
      schema: "pipeline.project-onboarding.v4",
    },
  });
});

// AC-3: the property, not the string. Whatever command the bootstrap's own `nextAction`
// names -- for every one of PROJECT_ONBOARDING_CONTROLLING_NON_READY_STATUSES, not just the
// one status the two tests above happen to use -- the readiness guard's own real admission
// function must admit it. The two cannot diverge: this repository has already been bitten
// once by a refusal naming a command the guard refused (backlog:
// 2026-08-28-the-readiness-guard-blocks-the-recovery-command-it-names.md).
test("NVA-K-DRIVERREACH: whatever command a not-ready bootstrap's nextAction names, the readiness guard admits it -- the property, not a string", () => {
  for (const lifecycleStatus of PROJECT_ONBOARDING_CONTROLLING_NON_READY_STATUSES) {
    const cwd = ROOT_CURRENT;
    const result = preflight({
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd,
      requireProjectOnboardingReadyFn() {
        throw new ProjectOnboardingReadyError(
          "PORG-NOT-READY",
          "raw lifecycle message",
          { intent: "bootstrap", lifecycleStatus },
        );
      },
    });
    assert.equal(result.nextAction.kind, "command", lifecycleStatus);
    assert.equal(result.nextAction.mutation, false, lifecycleStatus);
    const command = commandFromNextAction(result.nextAction);
    assert.equal(isSanctionedLifecycleCommand(command, cwd), true, `${lifecycleStatus}: ${command}`);
  }
});

test("preflight declares the Claude runner when CLAUDECODE marks the session", () => {
  const cwd = ROOT_CURRENT;
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: pluginList(),
    read: () => manifest,
    cwd,
  });
  assert.deepEqual(result.nextAction.argv.slice(-2), ["--runner", "claude"]);
});

test("preflight keeps the Codex runner default for any non-Claude-Code session", () => {
  for (const env of [{}, { CLAUDECODE: "0" }, { CLAUDECODE: "true" }]) {
    const result = preflight({
      env,
      pluginList: pluginList(),
      read: () => manifest,
      cwd: ROOT_CURRENT,
    });
    assert.deepEqual(result.nextAction.argv.slice(-2), ["--runner", "codex"], JSON.stringify(env));
  }
});

// Backlog: a-po-ceremony-in-the-po-s-own-terminal-resolves-the-wrong-runner.md.
// resolveActiveRunner is the ONE shared implementation both project-onboarding-v3.mjs
// and pipeline-start-preflight.mjs route through -- these pin its own contract
// directly, independent of either call site's own wiring choices.
const CLAUDE_DEFAULT_SOURCE = 'schema: "pipeline.user.v3"\nrunners:\n  default: "claude"\n';
const CODEX_DEFAULT_SOURCE = 'schema: "pipeline.user.v3"\nrunners:\n  default: "codex"\n';

test("resolveActiveRunner: a genuine Codex session resolves codex even in a claude-default repository", () => {
  const runner = resolveActiveRunner({
    env: { CODEX_SESSION_ID: "codex-session-1" },
    rootDir: ROOT_REPO,
    read: () => CLAUDE_DEFAULT_SOURCE,
  });
  assert.equal(runner, "codex");
  const viaThread = resolveActiveRunner({
    env: { CODEX_THREAD_ID: "codex-thread-1" },
    rootDir: ROOT_REPO,
    read: () => CLAUDE_DEFAULT_SOURCE,
  });
  assert.equal(viaThread, "codex");
});

test("resolveActiveRunner: a signal-less shell in a claude-default repository resolves claude", () => {
  const runner = resolveActiveRunner({
    env: {},
    rootDir: ROOT_REPO,
    read: () => CLAUDE_DEFAULT_SOURCE,
  });
  assert.equal(runner, "claude");
});

test("resolveActiveRunner: a signal-less shell in a repository declaring nothing resolves codex", () => {
  const noRootDir = resolveActiveRunner({ env: {} });
  assert.equal(noRootDir, "codex");
  const unreadableSource = resolveActiveRunner({
    env: {},
    rootDir: ROOT_REPO,
    read: () => { throw new Error("ENOENT: pipeline.user.yaml"); },
  });
  assert.equal(unreadableSource, "codex");
  const noDeclaredDefault = resolveActiveRunner({
    env: {},
    rootDir: ROOT_REPO,
    read: () => 'schema: "pipeline.user.v3"\n',
  });
  assert.equal(noDeclaredDefault, "codex");
});

test("resolveActiveRunner: an actual CLAUDECODE/Antigravity signal is never overridden by a declared default", () => {
  assert.equal(resolveActiveRunner({
    env: { CLAUDECODE: "1" },
    rootDir: ROOT_REPO,
    read: () => CODEX_DEFAULT_SOURCE,
  }), "claude");
  assert.equal(resolveActiveRunner({
    env: { ANTIGRAVITY_AGENT: "1" },
    rootDir: ROOT_REPO,
    read: () => CODEX_DEFAULT_SOURCE,
  }), "antigravity");
});

test("a rendered PO-facing re-run command always carries --runner explicitly", () => {
  // The under-specified shape: the agent's own original invocation never spelled
  // out --runner (it was resolved implicitly via resolveOnboardingCliRunner), so
  // the byte-faithful echo of argv would otherwise hand a human an ambiguous
  // command to type into their own, possibly signal-less, attended terminal.
  const argsWithoutRunner = ["kickoff-plan", "--root", ROOT_REPO, "--goal", "ship it", "--language", "en"];
  const rendered = formatOnboardingRerunCommand(argsWithoutRunner, "claude");
  assert.match(rendered, /--runner"\s*"claude"$/u);
  assert.ok(!argsWithoutRunner.includes("--runner"), "the original argv is never mutated");

  // Already-explicit --runner is preserved verbatim, never duplicated.
  const argsWithRunner = ["kickoff-plan", "--root", ROOT_REPO, "--runner", "codex", "--goal", "g", "--language", "en"];
  const renderedExplicit = formatOnboardingRerunCommand(argsWithRunner, "codex");
  assert.equal((renderedExplicit.match(/--runner/gu) ?? []).length, 1);
});

test("normal bootstrap receipt retains exact envelope measurement and over-budget state", () => {
  // Derived from the owner, never a literal: this probe must prove "over budget"
  // for whatever the budget is. As a literal one budget behind it silently became
  // an UNDER-budget payload when the budget was raised, inverting both assertions.
  const receipt = normalBootstrapPayloadReceipt({ schema: "test", payload: "x".repeat(BOOTSTRAP_PAYLOAD_MAX_BYTES + 1) });
  assert.equal(receipt.overBudget, true);
  assert.equal(receipt.truncated, false);
  assert.equal(receipt.originalMeasurement.withinBudget, false);
});

test("preflight selects one host-authorized capability boundary for WSL under Codex, including an explicit CLAUDECODE=0", () => {
  for (const env of [
    { WSL_DISTRO_NAME: "Ubuntu" },
    { WSL_INTEROP: "/run/WSL/1_interop" },
    { CLAUDECODE: "0", WSL_DISTRO_NAME: "Ubuntu" },
  ]) {
    const result = preflight({
      env,
      pluginList: pluginList(),
      read: () => manifest,
      cwd: ROOT_WSL,
    });
    assert.equal(result.executionBoundary, "host-authorized-wsl", JSON.stringify(env));
    assert.equal(result.nextAction.executionBoundary, "host-authorized-wsl", JSON.stringify(env));
    assert.equal(result.nextAction.argv[3], ROOT_WSL);
  }
});

// PX0-AC-13 rework: the pre-fix formula (`wsl ? "host-authorized-wsl" : "default"`)
// granted the Codex-only host-authorized boundary to a Claude Code session
// under WSL too, because it never consulted `runner`. This test discriminates
// exactly that defect: reverting the one-line fix in
// pipeline-start-preflight.mjs's `executionBoundary` computation (back to the
// runner-blind formula) turns this assertion red, while every other test in
// this file (all of which leave CLAUDECODE unset when combined with a WSL env,
// or leave WSL env unset when combined with CLAUDECODE) stays green -- proven
// manually during this task's verification pass, not left to reviewer trust.
test("PX0-AC-13: a Claude Code session under WSL never receives the Codex-only host-authorized boundary", () => {
  for (const env of [
    { CLAUDECODE: "1", WSL_DISTRO_NAME: "Ubuntu" },
    { CLAUDECODE: "1", WSL_INTEROP: "/run/WSL/1_interop" },
  ]) {
    const result = preflight({
      env,
      pluginList: pluginList(),
      read: () => manifest,
      cwd: ROOT_WSL,
    });
    assert.equal(result.executionBoundary, "default", JSON.stringify(env));
    assert.equal(result.nextAction.executionBoundary, "default", JSON.stringify(env));
    assert.deepEqual(result.nextAction.argv.slice(-2), ["--runner", "claude"], JSON.stringify(env));
  }
});

test("preflight distinguishes complete and malformed handoff by presence only", () => {
  const ready = preflight({
    env: {
      PIPELINE_CODEX_ONBOARDING_TICKET_ID: "private-ticket",
      PIPELINE_CODEX_ONBOARDING_TOKEN: "private-token",
    },
    pluginList: pluginList(),
    read: () => manifest,
  });
  assert.equal(ready.handoff, "ready");
  assert.equal(JSON.stringify(ready).includes("private-ticket"), false);
  assert.equal(JSON.stringify(ready).includes("private-token"), false);

  for (const env of [
    { PIPELINE_CODEX_ONBOARDING_TICKET_ID: "private-ticket" },
    { PIPELINE_CODEX_ONBOARDING_TOKEN: "private-token" },
    { PIPELINE_CODEX_ONBOARDING_TICKET_ID: "", PIPELINE_CODEX_ONBOARDING_TOKEN: "private-token" },
  ]) {
    assert.equal(preflight({
      env,
      pluginList: pluginList(),
      read: () => manifest,
    }).handoff, "malformed");
  }
});

test("preflight turns a loaded/installed mismatch into a typed refresh handoff", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList("0.4.5+new"),
    read: () => manifest,
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(result.version, "0.4.5+test");
  assert.equal(result.installedVersion, "0.4.5+new");
  assert.equal(pipelineStartPreflightExitCode(result), 0);
});

test("an exact registered local marketplace is a visible development source", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList("0.4.5+test", "local"),
    read: () => manifest,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.4.5+test");
  assert.equal(result.installedSource, "local-development");
  assert.deepEqual(installedPipelineIdentity(pluginList("0.4.5+test", "local")), {
    version: "0.4.5+test",
    source: "local-development",
  });
});

// NVA-PLUGIN-PRECEDENCE / D5: an attested local-development entry (exact local
// marketplace source + exact local install path) is an explicit, machine-local
// act of intent and wins over a coexisting eligible official entry for the same
// repository -- this used to fail closed as ambiguous; that was exactly the
// friction this task fixes (`codexAttestedLocalWinsOverOfficial`).
test("an attested local-development entry wins over a coexisting official entry (Codex, D5)", () => {
  const official = JSON.parse(pluginList("0.4.4", "git")()).installed[0];
  const local = JSON.parse(pluginList(
    "0.4.5+test",
    "local",
    "agent-pipeline-local",
  )()).installed[0];
  const both = () => JSON.stringify({ installed: [official, local], available: [] });
  assert.deepEqual(installedPipelineIdentity(both), { version: "0.4.5+test", source: "local-development" });
  const result = preflight({
    env: {},
    pluginList: both,
    read: () => manifest,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.4.5+test");
  assert.equal(result.installedSource, "local-development");
});

test("the isolated development id is accepted only from its exact local marketplace root", () => {
  for (const invalid of [
    pluginList("0.4.5+test", "git", "agent-pipeline-local"),
    () => {
      const entry = JSON.parse(pluginList(
        "0.4.5+test",
        "local",
        "agent-pipeline-local",
      )()).installed[0];
      entry.marketplaceSource.source = "/other/local-marketplace";
      return JSON.stringify({ installed: [entry], available: [] });
    },
  ]) {
    assert.equal(installedPipelineIdentity(invalid), null);
  }
});

test("unavailable registry remains non-blocking when the loaded identity is coherent", () => {
  for (const unavailable of [
    () => { throw new Error("unavailable"); },
    () => "{",
    () => JSON.stringify({ installed: [] }),
  ]) {
    const result = preflight({
      env: {},
      pluginList: unavailable,
      read: () => manifest,
    });
    assert.equal(result.status, "ready");
    assert.equal(result.installedVersion, null);
    assert.equal(result.installedSource, "unknown");
  }
});

test("installed version accepts only one exact enabled Agent-Pipeline entry", () => {
  assert.equal(installedPipelineVersion(pluginList()), "0.4.5+test");
  for (const invalid of [
    () => JSON.stringify({}),
    () => JSON.stringify({ installed: "invalid" }),
    () => JSON.stringify({ installed: [{
      pluginId: "pipeline-core@other",
      name: "pipeline-core",
      marketplaceName: "other",
      version: "9",
      installed: true,
      enabled: true,
      source: { source: "local", path: "/cache/other/plugins/pipeline-core" },
      marketplaceSource: { sourceType: "git", source: "https://example.invalid/other.git" },
    }] }),
    () => JSON.stringify({ installed: [
      JSON.parse(pluginList()()).installed[0],
      JSON.parse(pluginList("0.4.5+other")()).installed[0],
    ] }),
  ]) assert.equal(installedPipelineVersion(invalid), null);
});

test("missing or malformed manifest fails identity closed", () => {
  for (const read of [
    () => { throw new Error("missing"); },
    () => "{}",
    () => "{",
  ]) {
    const result = preflight({
      env: {},
      pluginList: pluginList(),
      read,
    });
    assert.equal(result.status, "plugin-identity-unavailable");
    assert.equal(result.version, null);
    assert.equal(pipelineStartPreflightExitCode(result), 2);
  }
});

test("a Claude session reads the Claude source manifest, never the Codex one", () => {
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: () => JSON.stringify([]),
    read: (path) => {
      if (String(path).replaceAll("\\", "/").endsWith(".claude-plugin/plugin.json")) return claudeManifest;
      throw new Error(`unexpected manifest path for the Claude runner: ${path}`);
    },
    cwd: ROOT_CURRENT,
  });
  assert.equal(result.version, "0.5.2+claude.test");
});

test("a non-Claude-Code session still reads the Codex source manifest, never the Claude one", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: (path) => {
      if (String(path).replaceAll("\\", "/").endsWith(".codex-plugin/plugin.json")) return manifest;
      throw new Error(`unexpected manifest path for the Codex runner: ${path}`);
    },
    cwd: ROOT_CURRENT,
  });
  assert.equal(result.version, "0.4.5+test");
});

test("Antigravity reads its own plugin manifest, never the Codex-shaped manifest", () => {
  const paths = [];
  const version = resolvePluginManifestVersion(ROOT_PLUGIN, "antigravity", (path) => {
    paths.push(String(path));
    if (String(path).replaceAll("\\", "/").endsWith("/plugin.json")) return JSON.stringify({ version: "0.6.2+antigravity.test" });
    throw new Error(`unexpected manifest path for Antigravity: ${path}`);
  });
  assert.equal(version, "0.6.2+antigravity.test");
  assert.deepEqual(paths, [join(ROOT_PLUGIN, "plugin.json")]);
});

test("a Claude bare-array registry resolves an attested local-development installation", () => {
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: claudePluginList(),
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => claudeManifest,
    cwd: ROOT_CURRENT,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.5.2+claude.test");
  assert.equal(result.installedSource, "local-development");
  assert.deepEqual(
    installedPipelineIdentity(claudePluginList(), "claude", claudeKnownMarketplaces()),
    { version: "0.5.2+claude.test", source: "local-development" },
  );
});

// NVA-PLUGIN-PRECEDENCE / D1: an attested local-development entry (registered as
// a `directory`-source marketplace in the host's own `known_marketplaces.json`,
// as `claudeKnownMarketplaces()`'s default fixture is) is an explicit,
// machine-local act of intent and wins over a coexisting eligible official
// entry -- this used to fail closed as ambiguous; that was exactly the bug
// this task fixes (`claudeAttestedLocalWinsOverOfficial`).
test("an attested local-development entry wins over a coexisting official entry (D1)", () => {
  const both = () => JSON.stringify([
    { id: "pipeline-core@agent-pipeline-local", version: "0.5.2+claude.test", scope: "local", enabled: true },
    { id: "pipeline-core@agent-pipeline", version: "0.5.1+claude.b", scope: "local", enabled: true },
  ]);
  assert.deepEqual(
    installedPipelineIdentity(both, "claude", claudeKnownMarketplaces()),
    { version: "0.5.2+claude.test", source: "local-development" },
  );
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: both,
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => claudeManifest,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.5.2+claude.test");
  assert.equal(result.installedSource, "local-development");
});

// D2: an UNATTESTED local id carries no proven intent, so it must not silently
// win over a coexisting official entry either -- the pair stays exactly the
// pre-existing ambiguous/fail-closed outcome, unchanged by D1.
test("an unattested local-development entry does not win over a coexisting official entry", () => {
  const both = () => JSON.stringify([
    { id: "pipeline-core@agent-pipeline-local", version: "0.5.2+claude.a", scope: "local", enabled: true },
    { id: "pipeline-core@agent-pipeline", version: "0.5.1+claude.b", scope: "local", enabled: true },
  ]);
  const unattested = () => JSON.stringify({});
  assert.deepEqual(
    installedPipelineIdentity(both, "claude", unattested),
    { version: null, source: "unknown", ambiguous: true },
  );
});

// D4: two eligible LOCAL entries are a genuine registry duplicate, not an
// expression of intent -- they must still fail closed as ambiguous.
test("two eligible Claude local-development entries still collide as ambiguous", () => {
  const twoLocal = () => JSON.stringify([
    { id: "pipeline-core@agent-pipeline-local", version: "0.5.2+claude.a", scope: "local", enabled: true },
    { id: "pipeline-core@agent-pipeline-local", version: "0.5.3+claude.b", scope: "user", enabled: true },
  ]);
  assert.deepEqual(
    installedPipelineIdentity(twoLocal, "claude", claudeKnownMarketplaces()),
    { version: null, source: "unknown", ambiguous: true },
  );
});

// GF-111: a `scope: "project"` entry belonging to a DIFFERENT project on the same
// host must never count toward THIS session's ambiguity check -- only entries
// for the current project (or scope "user"/"local", which are not project-scoped
// at all) can ever conflict with each other for the running cwd. Fixture: one
// scope:"user" entry (no projectPath) plus two scope:"project" entries for two
// different projects, all sharing id `pipeline-core@agent-pipeline`.
const threeEntriesFixture = () => JSON.stringify([
  { id: "pipeline-core@agent-pipeline", version: "0.5.4", scope: "user", enabled: true },
  {
    id: "pipeline-core@agent-pipeline", version: "0.5.4", scope: "project", enabled: true,
    projectPath: ROOT_MINE,
  },
  {
    id: "pipeline-core@agent-pipeline", version: "0.5.4", scope: "project", enabled: true,
    projectPath: ROOT_OTHER,
  },
]);

test("a Claude project-scope entry for an unrelated project never counts toward this session's ambiguity", () => {
  // cwd matches NEITHER project-scope entry's projectPath: both drop out of eligibility,
  // leaving the scope:"user" entry as the single match -- resolves cleanly, not ambiguous.
  const cwd = ROOT_THIRD;
  const identity = installedPipelineIdentity(threeEntriesFixture, "claude", claudeKnownMarketplaces(), cwd);
  assert.deepEqual(identity, { version: "0.5.4", source: "unknown" });
  // Routed through preflight() (hermetic observe default): this test is
  // about scope-eligibility logic, not the origin/content attestation.
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: threeEntriesFixture,
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => JSON.stringify({ version: "0.5.4" }),
    cwd,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.5.4");
  assert.equal(result.installedSource, "unknown");
});

// PO decision 2026-08-11 (backlog/items/2026-08-11-preflight-user-and-matching-project-
// scope-still-collide-as-ambiguous.md, option 2): a repo-committed scope:"project"
// registration is a team decision and beats a machine-wide scope:"user" default for the
// same id -- it now SHADOWS the coexisting scope:"user" entry rather than merely coexisting
// with it as ambiguous. This supersedes the prior "explicitly forbidden" precedence-rule
// stance: the PO has now explicitly authorized this precedence.
test("a Claude project-scope entry matching cwd shadows a coexisting unrelated user-scope entry", () => {
  const cwd = ROOT_MINE;
  const identity = installedPipelineIdentity(threeEntriesFixture, "claude", claudeKnownMarketplaces(), cwd);
  assert.deepEqual(identity, { version: "0.5.4", source: "unknown" });
  // Routed through preflight() (hermetic observe default): this test is
  // about scope-precedence logic, not the origin/content attestation.
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: threeEntriesFixture,
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => JSON.stringify({ version: "0.5.4" }),
    cwd,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedVersion, "0.5.4");
  assert.equal(result.installedSource, "unknown");
});

// The shadowing rule is never a hardcoded "collapse to 1": two genuinely eligible
// scope:"project" entries for the SAME id and the SAME cwd are a real registry duplicate,
// not a scope-precedence case, and must still fail closed as ambiguous.
test("two eligible Claude project-scope entries for the same id and cwd still collide as ambiguous", () => {
  const duplicateProjectFixture = () => JSON.stringify([
    {
      id: "pipeline-core@agent-pipeline", version: "0.5.4", scope: "project", enabled: true,
      projectPath: ROOT_MINE,
    },
    {
      id: "pipeline-core@agent-pipeline", version: "0.5.5", scope: "project", enabled: true,
      projectPath: ROOT_MINE,
    },
  ]);
  const cwd = ROOT_MINE;
  const identity = installedPipelineIdentity(duplicateProjectFixture, "claude", claudeKnownMarketplaces(), cwd);
  assert.deepEqual(identity, { version: null, source: "unknown", ambiguous: true });
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: duplicateProjectFixture,
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => JSON.stringify({ version: "0.5.4" }),
    cwd,
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(result.installedVersion, null);
  assert.equal(result.installedSource, "unknown");
  assertRefreshAdvisory(result);
});

test("a malformed, non-array, or empty Claude registry yields no identity without crashing", () => {
  for (const invalid of [
    () => { throw new Error("unavailable"); },
    () => "{",
    () => JSON.stringify({}),
    () => JSON.stringify([]),
  ]) {
    assert.equal(installedPipelineIdentity(invalid, "claude", claudeKnownMarketplaces()), null);
    const result = preflight({
      env: { CLAUDECODE: "1" },
      pluginList: invalid,
      knownMarketplaces: claudeKnownMarketplaces(),
      read: () => claudeManifest,
    });
    assert.equal(result.status, "ready");
    assert.equal(result.installedVersion, null);
    assert.equal(result.installedSource, "unknown");
  }
});

test("a Claude version mismatch between loaded and installed identity requires refresh", () => {
  const result = preflight({
    env: { CLAUDECODE: "1" },
    pluginList: claudePluginList("0.5.2+claude.other"),
    knownMarketplaces: claudeKnownMarketplaces(),
    read: () => claudeManifest,
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(result.version, "0.5.2+claude.test");
  assert.equal(result.installedVersion, "0.5.2+claude.other");
  assert.equal(pipelineStartPreflightExitCode(result), 0);
});

test("the Claude local-development id is accepted only from an attested directory-source marketplace", () => {
  for (const knownMarketplaces of [
    claudeKnownMarketplaces("agent-pipeline-local", "relative/path"),
    () => JSON.stringify({ "agent-pipeline-local": { source: { source: "github", path: ROOT_REPO } } }),
    () => JSON.stringify({}),
    () => JSON.stringify({ "agent-pipeline-local": { source: { source: "directory", path: "/repo/./x/.." } } }),
    () => { throw new Error("registry unavailable"); },
    () => "{",
  ]) {
    assert.equal(
      installedPipelineIdentity(claudePluginList(), "claude", knownMarketplaces),
      null,
    );
  }
});

// Greenfield runner regression: a cache directory can retain an old installer
// while keeping the same cachebuster/manifest version as its marketplace
// source. Version comparison alone would call this current; the binding must
// compare the complete physical snapshots and make the discrepancy actionable.
test("Codex registry binding rejects equal manifest versions with stale cached installer bytes", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-codex-registry-content-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const sourceRoot = join(base, "marketplace", "plugins", "pipeline-core");
  const installedRoot = join(base, "cache", "pipeline-core", "candidate");
  const version = "0.6.2+codex.20260917090016.4c10f238";
  const writePlugin = (root, installer) => {
    mkdirSync(join(root, ".codex-plugin"), { recursive: true });
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, ".codex-plugin", "plugin.json"), JSON.stringify({ name: "pipeline-core", version }));
    writeFileSync(join(root, "scripts", "pre-push-hook-install.mjs"), installer);
  };
  writePlugin(sourceRoot, "export const installer = 'current';\n");
  writePlugin(installedRoot, "export const installer = 'current';\n");

  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: sourceRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
  }), {
    status: "ready", reasonCodes: [],
    contentSha256: snapshotPhysicalPluginRoot(sourceRoot).contentSha256,
  });

  writeFileSync(join(installedRoot, "scripts", "pre-push-hook-install.mjs"), "export const installer = 'stale';\n");
  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: sourceRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
  }), {
    status: "unavailable",
    reasonCodes: ["IPA-HOST-REGISTRY-CONTENT-MISMATCH"],
  });

  const manifestPath = ".codex-plugin/plugin.json";
  const stableContentSha256 = "e".repeat(64);
  const manifestSnapshot = (bytes, contentSha256 = stableContentSha256, files = true) => (root) => ({
    root,
    contentSha256,
    files: files ? [{ path: manifestPath, sha256: "a".repeat(64), bytes: Buffer.from(bytes) }] : [],
  });
  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: sourceRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
    snapshot: manifestSnapshot(JSON.stringify({ name: "other-plugin", version })),
  }), {
    status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-MANIFEST-MISMATCH"],
  });
  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: sourceRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
    snapshot: manifestSnapshot(JSON.stringify({ name: "pipeline-core", version }), "malformed"),
  }), {
    status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-CONTENT-MISMATCH"],
  });
  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: sourceRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
    snapshot: manifestSnapshot("", stableContentSha256, false),
  }), {
    status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-CONTENT-MISMATCH"],
  });
  const aliasRoot = join(base, "marketplace-alias", "plugins", "pipeline-core");
  mkdirSync(join(base, "marketplace-alias", "plugins"), { recursive: true });
  if (!symlinkOrSkip(t, sourceRoot, aliasRoot, "dir")) return;
  assert.deepEqual(observeCodexRegistryContentBinding({
    registrySourcePluginRoot: aliasRoot,
    installedPluginRoot: installedRoot,
    plugin: { name: "pipeline-core", version },
  }), {
    status: "unavailable", reasonCodes: ["SNT-A2-SOURCE-ROOT-UNSAFE"],
  });
});

test("Codex direct local registry binding supplies its verified content identity", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-codex-registry-identity-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const marketplaceRoot = join(base, "marketplace");
  const registrySourcePluginRoot = join(marketplaceRoot, "plugins", "pipeline-core");
  const installedPluginRoot = join(base, "cache", "pipeline-core", "0.4.5-test");
  const version = "0.4.5+test";
  const pluginManifest = JSON.stringify({ name: "pipeline-core", version, hooks: "./hooks/codex-hooks.json" });
  for (const root of [registrySourcePluginRoot, installedPluginRoot]) {
    mkdirSync(join(root, ".codex-plugin"), { recursive: true });
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, ".codex-plugin", "plugin.json"), pluginManifest);
    writeFileSync(join(root, "scripts", "pipeline-start-preflight.mjs"), "export {};\n");
  }
  const scriptUrl = pathToFileURL(join(installedPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const contentSha256 = snapshotPhysicalPluginRoot(installedPluginRoot).contentSha256;
  const result = preflight({
    env: { CODEX_SESSION_ID: "controlled-test" },
    cwd: ROOT_CURRENT,
    scriptUrl,
    read: () => JSON.stringify({ version }),
    pluginList: () => JSON.stringify({ installed: [{
      pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core",
      marketplaceName: "agent-pipeline-local", version,
      installed: true, enabled: true,
      source: { source: "local", path: registrySourcePluginRoot },
      marketplaceSource: { sourceType: "local", source: marketplaceRoot },
    }], available: [] }),
  });
  assert.equal(result.status, "ready");
  assert.equal(result.installedPluginAttestation.status, "not-required");
  assert.deepEqual(result.rulesetSource.loadedIdentity, {
    status: "available", algorithm: "content-sha256", value: contentSha256,
  });
  assert.deepEqual(result.rulesetSource.installedIdentity, result.rulesetSource.loadedIdentity);
});

test("a Gitless Codex local-development install is ready only with its installer-owned receipt", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-installed-receipt-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const installedRoot = join(base, "cache", "pipeline-core", "0.4.5-test");
  const marketplaceRoot = join(base, "marketplace");
  const registrySourcePluginRoot = join(marketplaceRoot, "plugins", "pipeline-core");
  mkdirSync(join(installedRoot, "scripts"), { recursive: true });
  mkdirSync(registrySourcePluginRoot, { recursive: true });
  const scriptUrl = pathToFileURL(join(installedRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const localPluginList = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
    version: "0.4.5+test", installed: true, enabled: true,
    source: { source: "local", path: registrySourcePluginRoot },
    marketplaceSource: { sourceType: "local", source: marketplaceRoot },
  }], available: [] });
  const contentSha256 = "9".repeat(64);
  const verified = preflight({
    env: {}, pluginList: localPluginList,
    read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn(input) {
      assert.equal(input.installedPluginRoot, installedRoot);
      assert.equal(input.provider, "codex");
      assert.equal(input.registrySourcePluginRoot, registrySourcePluginRoot);
      return {
        schema: "pipeline.installed-plugin-attestation-verification.v1", status: "verified",
        request: { installedContentSha256: contentSha256 }, receiptId: "a".repeat(64), externalReceiptIdentitySha256: "b".repeat(64),
      };
    },
  });
  assert.equal(verified.status, "ready");
  assert.equal(verified.installedPluginAttestation.status, "verified");
  assert.deepEqual(verified.rulesetSource.loadedIdentity, { status: "available", algorithm: "content-sha256", value: contentSha256 });
  assert.deepEqual(verified.rulesetSource.installedIdentity, verified.rulesetSource.loadedIdentity);

  const unavailable = preflight({
    env: {}, pluginList: localPluginList,
    read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => ({
      schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"],
    }),
    resolveCodexAttestationSourceFn: () => ({ status: "registry-source", sourcePluginRoot: null, reasonCodes: [] }),
  });
  assert.equal(unavailable.status, "plugin-attestation-required");
  assert.equal(pipelineStartPreflightExitCode(unavailable), 2);
  assert.equal(unavailable.installedPluginAttestation.reasonCodes[0], "IPA-HOST-LOCATOR-UNAVAILABLE");
  assert.equal(unavailable.installedPluginAttestation.setupAction.kind, "host-postinstall");
  assert.equal(unavailable.installedPluginAttestation.setupAction.requiresPoApproval, false);
  assert.equal(unavailable.installedPluginAttestation.setupAction.argv.includes("write-local-from-codex-registry"), true);
  assert.equal(unavailable.installedPluginAttestation.setupAction.argv.includes("--source-plugin-root"), false,
    "the host writer must resolve Codex's registered marketplace source rather than inherit an arbitrary checkout");
  assert.deepEqual(unavailable.installedPluginAttestation.terminalTemplate, {
    templateId: "installed-plugin-attestation-setup",
    builderId: "installed-plugin-attestation-setup",
    revision: 1,
    values: { provider: "codex", version: "0.4.5+test", installedPluginRoot: installedRoot },
  });
  assert.equal(unavailable.nextAction.kind, "host-postinstall");
  assert.equal(unavailable.nextAction.executionBoundary, "host");

  const staleCheckout = preflight({
    env: {}, pluginList: localPluginList,
    read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => ({
      schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"],
    }),
    resolveCodexAttestationSourceFn: () => ({
      status: "unavailable",
      reasonCodes: ["IPA-HOST-SOURCE-MISMATCH", "SNT-A2-MANIFEST-MISMATCH"],
    }),
  });
  assert.equal(staleCheckout.status, "plugin-attestation-required");
  assert.deepEqual(staleCheckout.installedPluginAttestation.reasonCodes, [
    "IPA-HOST-LOCATOR-UNAVAILABLE", "IPA-HOST-SOURCE-MISMATCH", "SNT-A2-MANIFEST-MISMATCH",
  ]);
  assert.equal(staleCheckout.installedPluginAttestation.setupAction, undefined);
  assert.equal(staleCheckout.nextAction, null, "a divergent checkout must never render a deterministically failing host action");

  const exactCheckout = preflight({
    env: {}, pluginList: localPluginList,
    read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => ({
      schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"],
    }),
    resolveCodexAttestationSourceFn: () => ({
      status: "checkout-source", sourcePluginRoot: "/trusted/source/plugins/pipeline-core", reasonCodes: [],
    }),
  });
  assert.equal(exactCheckout.nextAction.argv.includes("--source-plugin-root"), true);
  assert.equal(exactCheckout.nextAction.argv.includes("/trusted/source/plugins/pipeline-core"), true);

  const mismatchedRegistry = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
    version: "0.4.4+test", installed: true, enabled: true,
    source: { source: "local", path: registrySourcePluginRoot },
    marketplaceSource: { sourceType: "local", source: marketplaceRoot },
  }], available: [] });
  const mismatch = preflight({
    env: {}, pluginList: mismatchedRegistry, read: () => manifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => { throw new Error("missing attestation must be resolved before soft refresh"); },
  });
  assert.equal(mismatch.status, "plugin-attestation-required");
  assert.equal(pipelineStartPreflightExitCode(mismatch), 2);
  assert.equal(mismatch.nextAction, null, "an unresolved registry source cannot produce a host writer action");
});

// C30G-D3 (AC-108, fresh bounded attempt): after a plugin reload the readback must say what differs and what to do. The
// registry stays authoritative; the text is advice for a person, never an action, and carries no path.
test("C30G-D3: a Claude registry that lists another pipeline-core version says so, with both versions and the one recovery, and still has no nextAction", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-claude-reload-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const installedRoot = join(base, "cache", "pipeline-core", "loaded");
  mkdirSync(join(installedRoot, "scripts"), { recursive: true });
  const scriptUrl = pathToFileURL(join(installedRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const result = preflight({
    env: { CLAUDECODE: "1" }, pluginList: claudePluginList("0.5.2+claude.previous"),
    knownMarketplaces: claudeKnownMarketplaces(), read: () => claudeManifest, scriptUrl,
    verifyLocalInstalledPluginReceiptFn: () => { throw new Error("no binding means no receipt verification"); },
  });
  assert.equal(result.status, "plugin-attestation-required");
  assert.deepEqual(result.installedPluginAttestation.reasonCodes, ["IPA-HOST-REGISTRY-BINDING-UNAVAILABLE"]);
  assert.equal(result.nextAction, null, "the deliberate null stays: no source path is guessed");
  const repair = result.installedPluginAttestation.repair;
  assert.equal(typeof repair, "string", "a deliberate null still tells the person what to do");
  assert.match(repair, /0\.5\.2\+claude\.test/u, "the loaded version");
  assert.match(repair, /0\.5\.2\+claude\.previous/u, "the version the host registry lists");
  assert.match(repair, /restart/iu);
  assert.match(repair, /references\/local-plugin-attestation\.md/u);
  assert.doesNotMatch(repair, /\/cache\/claude|installPath|projectPath/u, "no path is printed");
  assert.deepEqual(executableActionPaths(result.installedPluginAttestation), [], "nothing executable");
  const scoped = preflight({
    env: { CLAUDECODE: "1" }, pluginList: claudePluginList("0.5.2+claude.previous"),
    knownMarketplaces: claudeKnownMarketplaces(), read: () => claudeManifest, scriptUrl, role: "goldfish",
  });
  assert.equal(scoped.installedPluginAttestation.repair, repair, "advice is not withheld from a Goldfish");
});

// C30J-J8 (AC-112, fresh bounded attempt): the bootstrap may offer the agent-runnable hook refresh only for a loaded plugin
// whose attestation is good. A reload that leaves the attestation unresolved keeps its closed, human recovery: stale hooks are
// still reported, but the hook refresh neither replaces the null action nor leaks an executable.
test("C30J-J8: stale mandatory hooks beside plugin-attestation-required keep nextAction null and add no hook refresh action", (t) => {
  const base = mkdtempSync(join(tmpdir(), "preflight-claude-reload-hooks-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const installedRoot = join(base, "cache", "pipeline-core", "loaded");
  mkdirSync(join(installedRoot, "scripts"), { recursive: true });
  const scriptUrl = pathToFileURL(join(installedRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const staleHooks = () => ({ schema: "pipeline.clone-provisioning-report.v1", status: "ready", checks: [
    { id: "pre-commit-hook", status: "refresh" }, { id: "commit-msg-hook", status: "refresh" }, { id: "pre-push-hook", status: "current" },
  ] });
  for (const role of [undefined, "elephant", "goldfish"]) {
    const result = preflight({
      env: { CLAUDECODE: "1" }, pluginList: claudePluginList("0.5.2+claude.previous"),
      knownMarketplaces: claudeKnownMarketplaces(), read: () => claudeManifest, scriptUrl, checkCloneProvisioningFn: staleHooks,
      verifyLocalInstalledPluginReceiptFn: () => { throw new Error("no binding means no receipt verification"); },
      ...(role === undefined ? {} : { role }),
    });
    assert.equal(result.status, "plugin-attestation-required", `${role}: the attestation stays the one blocker`);
    assert.equal(pipelineStartPreflightExitCode(result), 2);
    assert.equal(result.nextAction, null, `${role}: the deliberate null stays; the hook refresh does not fill it`);
    assert.deepEqual(executableActionPaths(result.installedPluginAttestation), [], `${role}: nothing executable in the attestation`);
    assert.equal(typeof result.installedPluginAttestation.repair, "string", `${role}: the human recovery text stays`);
    assert.deepEqual((result.staleHookSnapshots ?? []).map((entry) => entry.id).sort(), ["commit-msg-hook", "pre-commit-hook"],
      `${role}: the staleness stays typed and visible`);
  }
});

// C30J-J24 (AC-112): under a soft `plugin-refresh-required` whose ONLY cause is the version mismatch, stale mandatory hooks carry the
// one typed refresh action for the Elephant; the status stays soft. Every other soft cause, the Goldfish/Critic roles and a hard
// status keep the old shape (advisory or null action, staleness typed). The pin file (P7) carries the journey and the RED mutants.
test("C30J-J24: a version-mismatch-only soft refresh with stale hooks carries the one typed refresh action, and nothing else changes", () => {
  const stale = () => ({ schema: "pipeline.clone-provisioning-report.v1", status: "ready", checks: [
    { id: "pre-commit-hook", status: "refresh" }, { id: "commit-msg-hook", status: "refresh" }, { id: "pre-push-hook", status: "current" },
  ] });
  for (const role of [undefined, "elephant"]) {
    const result = preflight({ env: {}, pluginList: pluginList("0.4.4+test"), read: () => manifest, checkCloneProvisioningFn: stale, ...(role === undefined ? {} : { role }) });
    assert.equal(result.status, "plugin-refresh-required", `${role}: the status stays soft`);
    assert.equal(pipelineStartPreflightExitCode(result), 0);
    assert.equal(result.nextAction.kind, "command");
    assert.equal(result.nextAction.mutation, true);
    assert.equal(result.nextAction.argv[0], resolve(result.pluginRoot, "scripts", "refresh-mandatory-hooks.mjs"), "the LOADED plugin's own script");
    assert.deepEqual(result.nextAction.argv.slice(1), ["--root", resolve(process.cwd())]);
    assert.deepEqual(result.nextAction.expected, { schema: "pipeline.mandatory-hook-refresh.v1", status: "ready" });
    assert.deepEqual(result.nextAction.refreshes, ["commit-msg-hook", "pre-commit-hook"]);
  }
  for (const role of ["goldfish", "critic"]) {
    const result = preflight({ env: {}, pluginList: pluginList("0.4.4+test"), read: () => manifest, checkCloneProvisioningFn: stale, role });
    assert.equal(result.status, "plugin-refresh-required");
    assertRefreshAdvisory(result);
  }
  // a current readback beside the same soft cause is still exactly the advisory
  const current = preflight({ env: {}, pluginList: pluginList("0.4.4+test"), read: () => manifest });
  assert.equal(current.status, "plugin-refresh-required");
  assertRefreshAdvisory(current);
  // a failed attestation beside the same stale hooks: no action
  const failedAttestation = preflight({ env: {}, pluginList: pluginList("0.4.4+test"), read: () => manifest, checkCloneProvisioningFn: stale,
    observe: () => ({ schema: "pipeline.public-core-observation.v1", status: "rejected", reasonCodes: ["SNT-A2-SOURCE-DIRTY"] }) });
  assert.equal(failedAttestation.status, "plugin-refresh-required");
  assertRefreshAdvisory(failedAttestation);
});

test("C30G-D3: the registry-binding repair text prints 'none' when the snapshot lists no pipeline-core entry, and survives an unreadable snapshot", () => {
  const describe = preflightModule.describeClaudeRegistryBindingRepair;
  assert.equal(typeof describe, "function");
  for (const snapshot of [JSON.stringify([]), null, "{", JSON.stringify([{ id: "other-plugin@market", version: "9.9.9" }])]) {
    const text = describe({ version: "1.2.3+claude.x", pluginListSnapshot: snapshot });
    assert.match(text, /1\.2\.3\+claude\.x/u, String(snapshot));
    assert.match(text, /registry lists: none/u, String(snapshot));
    assert.doesNotMatch(text, /9\.9\.9/u, "another plugin's version is not printed");
  }
  // The binding is also null when the registry lists the loaded version but no single enabled entry binds to this root:
  // the text must not ask for an update to a version the registry already lists.
  const sameVersion = describe({ version: "1.2.3+claude.x", pluginListSnapshot: JSON.stringify([{ id: "pipeline-core@agent-pipeline-local", version: "1.2.3+claude.x" }]) });
  assert.match(sameVersion, /registry lists: 1\.2\.3\+claude\.x\./u);
  assert.match(sameVersion, /no single enabled entry binds to this loaded root/u);
  assert.doesNotMatch(sameVersion, /so that the registry lists/u, "no version gap is claimed");
  const bounded = describe({
    version: "1.0.0",
    pluginListSnapshot: JSON.stringify(Array.from({ length: 20 }, (_, index) => ({ id: "pipeline-core@agent-pipeline-local", version: `0.${index}.0\u0007${"x".repeat(200)}` }))),
  });
  assert.ok(bounded.length < 1200, "the text is bounded");
  assert.doesNotMatch(bounded, /[\u0000-\u001f]/u, "control characters are stripped");
});

test("C30G-D3: local-plugin-attestation.md has one 'After a plugin reload or update' section: happy path first, then each recovery by code with its command", () => {
  const doc = readFileSync(fileURLToPath(new URL("../skills/pipeline-start/references/local-plugin-attestation.md", import.meta.url)), "utf8");
  const heading = doc.indexOf("## After a plugin reload or update");
  assert.ok(heading >= 0, "the section exists");
  const next = doc.indexOf("\n## ", heading + 5);
  const section = doc.slice(heading, next === -1 ? undefined : next);
  assert.ok(section.length < 3500, "the section is short");
  const order = ["restart", "IPA-HOST-REGISTRY-BINDING-UNAVAILABLE", "HOOK-SNAPSHOT-STALE", "SDC-AUTHORITY-CAS", "SDC-AUTHORITY-HELD", "SDC-LOCK-HELD"].map((word) => section.indexOf(word));
  assert.ok(order.every((index) => index >= 0), `every step is named: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "happy path first, then the recoveries in this order");
  assert.match(section, /refresh-mandatory-hooks\.mjs --root/u);
  assert.match(section, /session-authority-repair\.mjs heal --root/u);
  assert.match(section, /session-authority-repair\.mjs release-lock --root <root> --no-pipeline-running --reason/u);
  assert.match(section, /session-authority-repair\.mjs move-aside --root <root> --no-goldfish-running --reason/u);
  assert.doesNotMatch(section, /\/home\/|[A-Z]:\\/u, "no machine path");
});

test("Agy managed copy missing a receipt has an exact host recovery action from a Git source", () => {
  const installedRoot = mkdtempSync(join(tmpdir(), "agy-managed-copy-"));
  const sourceRoot = fileURLToPath(new URL("../", import.meta.url));
  try {
    const value = preflight({
      cwd: process.cwd(), env: { ANTIGRAVITY_AGENT: "1" },
      read: () => JSON.stringify({ version: "0.7.0+antigravity.test" }),
      scriptUrl: pathToFileURL(join(installedRoot, "scripts", "pipeline-start-preflight.mjs")).href,
      observeAntigravityLoadedTopologyFn: ({ loadedPluginRoot }) => ({
        schema: "pipeline.antigravity-loaded-topology.v1", status: "current",
        loadedKind: "managed-copy", loadedPluginRoot, sourcePluginRoot: sourceRoot,
        executingGuardAssurance: "not-established-by-topology",
      }),
      verifyLocalInstalledPluginReceiptFn: () => ({
        schema: "pipeline.installed-plugin-attestation-verification.v1",
        status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"],
      }),
    });
    assert.equal(value.status, "plugin-attestation-required");
    assert.equal(value.nextAction?.kind, "host-postinstall");
    assert.equal(value.nextAction?.argv.includes("write-local"), true);
    assert.equal(value.nextAction?.argv.includes(sourceRoot), true);
    assert.equal(value.nextAction?.argv.includes(installedRoot), true);
    assert.equal(value.nextAction?.requiresPoApproval, false);
  } finally { rmSync(installedRoot, { recursive: true, force: true }); }
});

test("Codex attestation source selection binds only a verified checkout and retains sanitized observation codes", () => {
  const plugin = { name: "pipeline-core", version: "0.4.5+test" };
  const registrySourcePluginRoot = "/marketplace/plugins/pipeline-core";
  const ready = { schema: "pipeline.public-core-observation.v1", status: "ready", plugin };
  const gitlessRegistry = { schema: "pipeline.public-core-observation.v1", status: "rejected", reasonCodes: ["SNT-A2-GIT-MISSING"] };
  const exact = resolveCodexAttestationSourceForPreflight({
    cwd: ROOT_PROJECT, registrySourcePluginRoot, plugin,
    observe: ({ sourcePluginRoot }) => sourcePluginRoot === registrySourcePluginRoot ? gitlessRegistry : ready,
  });
  assert.deepEqual(exact, {
    status: "checkout-source",
    sourcePluginRoot: join(ROOT_PROJECT, "plugins", "pipeline-core"),
    reasonCodes: [],
  });

  const stale = resolveCodexAttestationSourceForPreflight({
    cwd: "/old-project", registrySourcePluginRoot, plugin,
    observe: () => ({ schema: "pipeline.public-core-observation.v1", status: "rejected", reasonCodes: ["SNT-A2-MANIFEST-MISMATCH"] }),
  });
  assert.equal(stale.status, "unavailable");
  assert.deepEqual(stale.reasonCodes, ["IPA-HOST-SOURCE-MISMATCH", "SNT-A2-MANIFEST-MISMATCH"]);

  const registryGitSource = resolveCodexAttestationSourceForPreflight({
    cwd: "/irrelevant-project", registrySourcePluginRoot, plugin,
    observe: () => ready,
  });
  assert.deepEqual(registryGitSource, { status: "registry-source", sourcePluginRoot: null, reasonCodes: [] });
});

test("a non-local Claude installation id reports unknown source without touching the host marketplace registry", () => {
  const officialList = claudePluginList("0.5.2+claude.test", "pipeline-core@agent-pipeline");
  assert.deepEqual(
    installedPipelineIdentity(officialList, "claude", () => {
      throw new Error("must not read the host marketplace registry for a non-local id");
    }),
    { version: "0.5.2+claude.test", source: "unknown" },
  );
});

// ---- origin/content attestation (design: bootstrap-origin-allowlist-and-codex-wsl-freshness.md §A) ----

test("preflight calls observe self-referentially with the loaded plugin root on both sides", () => {
  const calls = [];
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    observe(input) { calls.push(input); return readyObservation(); },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { sourcePluginRoot: result.pluginRoot, installedPluginRoot: result.pluginRoot });
  assert.equal(result.status, "ready");
});

test("an unattested origin keeps plugin refresh required and returns a non-executable advisory", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    observe: () => ({
      ...readyObservation(),
      candidate: { ...readyObservation().candidate, repository: "https://example.invalid/fork.git" },
    }),
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(pipelineStartPreflightExitCode(result), 0);
  assertRefreshAdvisory(result);
});

test("the second reviewed origin (SSH form) also attests as ready", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    observe: () => ({
      ...readyObservation(),
      candidate: { ...readyObservation().candidate, repository: "git@github-public:agent-pipe-shared/agent-pipeline.git" },
    }),
  });
  assert.equal(result.status, "ready");
});

test("a rejected observation keeps plugin refresh required and returns a non-executable advisory", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    observe: () => ({ schema: "pipeline.public-core-observation.v1", status: "rejected", reasonCodes: ["SNT-A2-SOURCE-DIRTY"] }),
  });
  assert.equal(result.status, "plugin-refresh-required");
  assert.equal(pipelineStartPreflightExitCode(result), 0);
  assertRefreshAdvisory(result);
});

test("a missing manifest still hard-fails to plugin-identity-unavailable without invoking the attestation", () => {
  let called = false;
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => { throw new Error("missing"); },
    observe: () => { called = true; return readyObservation(); },
  });
  assert.equal(result.status, "plugin-identity-unavailable");
  assert.equal(result.nextAction, null);
  assert.equal(called, false);
  assert.equal(pipelineStartPreflightExitCode(result), 2);
});

test("plugin-identity-unavailable keeps nextAction null even under a failing attestation", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => { throw new Error("missing"); },
    observe: () => ({ schema: "pipeline.public-core-observation.v1", status: "rejected", reasonCodes: ["SNT-A2-GIT-UNAVAILABLE"] }),
  });
  assert.equal(result.status, "plugin-identity-unavailable");
  assert.equal(result.nextAction, null);
});

// ---- .git-presence gate (Critic findings F2/F4, WP2-WP3-partA-rework-1) ----

function fixtureScriptUrl(pluginRoot) {
  return pathToFileURL(join(pluginRoot, "scripts", "pipeline-start-preflight.mjs")).href;
}

/**
 * A real, minimal, valid `.codex-plugin/plugin.json`-bearing git checkout
 * laid out exactly like self-application (`<gitRoot>/plugins/pipeline-core`),
 * with its origin set to an allowlisted Public-Core URL and a clean working
 * tree -- everything `observeGit`/`resolveSourceLayout`/`parseManifest`
 * require for a genuine "ready" attestation. Built with real `git` calls
 * (mkdtempSync fixture, not further stubbing) so the real default-selection
 * line in `observePipelineStartPreflight` actually executes end to end.
 *
 * Corrected per Critic finding F-C (MINOR, delta re-review `7aa84f0`): the
 * `mkdtempSync` root is canonicalized via `realpathSync` immediately, before
 * any git/fixture operation uses it, so `physicalDirectory()`'s
 * `realpathSync(path) !== path` check (`public-core-observation.mjs`) does
 * not fail closed on hosts where `os.tmpdir()` resolves through a symlink
 * (e.g. macOS `/var/folders`, some Windows TEMP setups) -- not a present red
 * on this host, where `os.tmpdir()` already is its own realpath.
 */
function buildSelfApplicationGitFixture() {
  const gitRoot = realpathSync(mkdtempSync(join(tmpdir(), "pipeline-start-preflight-git-fixture-")));
  const pluginRoot = join(gitRoot, "plugins", "pipeline-core");
  mkdirSync(join(pluginRoot, ".codex-plugin"), { recursive: true });
  writeFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), JSON.stringify({
    name: "pipeline-core",
    description: "fixture",
    hooks: "./hooks/codex-hooks.json",
    author: "fixture",
    license: "SUL-1.0",
    interface: "fixture",
    version: "0.0.1+fixture",
  }));
  const git = (args) => execFileSync("git", args, { cwd: gitRoot, stdio: ["ignore", "pipe", "pipe"] });
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  git(["remote", "add", "origin", "https://github.com/agent-pipe-shared/agent-pipeline.git"]);
  git(["add", "-A"]);
  git(["commit", "--quiet", "-m", "fixture"]);
  return { gitRoot, pluginRoot, scriptUrl: fixtureScriptUrl(pluginRoot) };
}

test("F2: attestation still runs, unmodified, when the loaded plugin root sits inside a real git checkout", () => {
  const calls = [];
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    observe(input) { calls.push(input); return readyObservation(); },
  });
  assert.equal(calls.length, 1,
    "this test's own real checkout has a real .git two levels above plugins/pipeline-core -- attestation must still be attempted");
  assert.equal(result.status, "ready");
});

test("F2: attestation is skipped entirely (not attempted, not failed) for a real installed-plugin-cache-style layout with no .git at all", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "pipeline-start-preflight-no-git-"));
  const pluginRoot = join(fixtureRoot, "cache", "agent-pipeline-local", "pipeline-core", "0.5.2");
  mkdirSync(pluginRoot, { recursive: true });
  let called = false;
  const result = observePipelineStartPreflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    scriptUrl: fixtureScriptUrl(pluginRoot),
    checkCloneProvisioningFn: readyCloneProvisioning,
    observe: () => { called = true; return readyObservation(); },
  });
  assert.equal(called, false, "the observer must never be invoked when no .git exists");
  assert.equal(result.status, "ready",
    "falls through to the pre-existing version/installedVersion-only decision, not plugin-refresh-required");
  rmSync(fixtureRoot, { recursive: true, force: true });
});

test("F4(c): the .git-presence gate skips real attestation for a no-.git fixture without injecting any observe stub", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "pipeline-start-preflight-f4c-"));
  const pluginRoot = join(fixtureRoot, "cache", "agent-pipeline-local", "pipeline-core", "0.5.2");
  mkdirSync(pluginRoot, { recursive: true });
  const result = observePipelineStartPreflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    scriptUrl: fixtureScriptUrl(pluginRoot),
    checkCloneProvisioningFn: readyCloneProvisioning,
  });
  assert.equal(result.status, "ready");
  assert.equal(result.pluginRoot, pluginRoot);
  rmSync(fixtureRoot, { recursive: true, force: true });
});

test("F4(a): runner claude reaches the real observePublicCoreIdentity default path, without any observe stub", () => {
  const fixture = buildSelfApplicationGitFixture();
  try {
    const result = observePipelineStartPreflight({
      env: { CLAUDECODE: "1" },
      pluginList: () => JSON.stringify({ installed: [] }),
      read: () => JSON.stringify({ version: "0.0.1+fixture" }),
      scriptUrl: fixture.scriptUrl,
      checkCloneProvisioningFn: readyCloneProvisioning,
    });
    assert.equal(result.status, "ready",
      "the real observePublicCoreIdentity path succeeds against this valid, allowlisted, clean self-application fixture");
  } finally {
    rmSync(fixture.gitRoot, { recursive: true, force: true });
  }
});

test("F4(b): runner codex reaches the real observeCodexPublicCoreIdentity default path, without any observe stub", () => {
  const fixture = buildSelfApplicationGitFixture();
  try {
    const result = observePipelineStartPreflight({
      env: {},
      pluginList: () => JSON.stringify({ installed: [] }),
      read: () => JSON.stringify({ version: "0.0.1+fixture" }),
      scriptUrl: fixture.scriptUrl,
      // This case calls observePipelineStartPreflight directly, so the
      // preflight() helper's hermetic onboarding default never reaches it. Same
      // stand-in, passed here: the case is about the refresh advisory, not about
      // whether this machine's live checkout is onboarded.
      requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "bootstrap" }),
    });
    // The identical fixture that lets runner "claude" succeed (F4(a) above)
    // fails closed here: observeCodexPublicCoreIdentity performs an
    // additional, Codex-only host-plugin-list attestation this test
    // environment cannot genuinely satisfy for a synthetic tmp path (no real
    // Codex host selects it, or a real host selects something else and
    // SNT-A2-CODEX-HOST-MISMATCH fires) -- this divergence from F4(a)'s
    // outcome, on the identical fixture, is the proof that the codex-only
    // default branch (not observePublicCoreIdentity) was genuinely reached.
    assert.equal(result.status, "plugin-refresh-required");
    assertRefreshAdvisory(result);
    assert.equal(pipelineStartPreflightExitCode(result), 0);
  } finally {
    rmSync(fixture.gitRoot, { recursive: true, force: true });
  }
});

// ---- ruleset-source observation (PX0-AC-08) ----

test("PX0-AC-08(a): a self-application/dev-checkout run emits a closed rulesetSource classed self-application with an available content-hash identity", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
  });
  assert.equal(result.status, "ready");
  assert.ok(result.rulesetSource, "this checkout has a real .git two levels above plugins/pipeline-core");
  assert.equal(result.rulesetSource.schema, "pipeline.ruleset-source.v1");
  assert.equal(result.rulesetSource.runner, "codex");
  assert.equal(result.rulesetSource.source.class, "self-application");
  assert.deepEqual(result.rulesetSource.loadedIdentity, {
    status: "available", algorithm: "content-sha256", value: "d".repeat(64),
  });
  assert.deepEqual(result.rulesetSource.installedIdentity, result.rulesetSource.loadedIdentity);
  assert.deepEqual(validateRulesetSource(result.rulesetSource), { valid: true, errors: [] });
});

test("PX0-AC-08(b): an ordinary no-.git installed-copy run emits a closed rulesetSource classed marketplace-public with honestly-unavailable identities that still validate", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "pipeline-start-preflight-rulesetsource-nogit-"));
  const pluginRoot = join(fixtureRoot, "cache", "agent-pipeline", "pipeline-core", "0.4.5");
  mkdirSync(pluginRoot, { recursive: true });
  try {
    const result = observePipelineStartPreflight({
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      scriptUrl: fixtureScriptUrl(pluginRoot),
      checkCloneProvisioningFn: readyCloneProvisioning,
    });
    assert.equal(result.status, "ready");
    assert.equal(result.installedSource, "remote");
    assert.ok(result.rulesetSource);
    assert.equal(result.rulesetSource.source.class, "marketplace-public");
    assert.deepEqual(result.rulesetSource.loadedIdentity, { status: "unavailable" });
    assert.deepEqual(result.rulesetSource.installedIdentity, { status: "unavailable" });
    assert.deepEqual(validateRulesetSource(result.rulesetSource), { valid: true, errors: [] });
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("PX0-AC-08(c): the previously-dangling freshnessHostActionForPreflight read of preflight.rulesetSource now observably binds a real value", () => {
  const wslEnv = { WSL_DISTRO_NAME: "Ubuntu" };
  const observeWithHash = (hash) => () => ({
    ...readyObservation(),
    plugin: { ...readyObservation().plugin, contentSha256: hash },
  });
  const resultA = preflight({
    env: wslEnv,
    pluginList: pluginList(),
    read: () => manifest,
    observe: observeWithHash("d".repeat(64)),
  });
  const resultB = preflight({
    env: wslEnv,
    pluginList: pluginList(),
    read: () => manifest,
    observe: observeWithHash("e".repeat(64)),
  });
  assert.equal(resultA.status, "ready");
  assert.equal(resultB.status, "ready");
  assert.notEqual(resultA.rulesetSource.loadedIdentity.value, resultB.rulesetSource.loadedIdentity.value);
  const actionA = freshnessHostActionForPreflight(resultA);
  const actionB = freshnessHostActionForPreflight(resultB);
  assert.ok(actionA && actionB, "both preflight results are ready under the host-authorized-wsl boundary");
  assert.notEqual(
    actionA.preflightSha256,
    actionB.preflightSha256,
    "if rulesetSource were still dangling/undefined, these two otherwise-identical preflights would bind the same digest",
  );
});

// ---- same-repo concurrent-session warning (PHX-WP-AAC01-MULTISESSION) ----

/**
 * A minimal real git checkout, independent of the plugin-identity/self-
 * application fixtures above -- used purely as the physical repository root
 * for session-descriptor registration/inspection. `cwd` for these tests is
 * this fixture root, decoupled from `scriptUrl`/`observe` (which stay on
 * this actual repo's own real self-application checkout, as in every other
 * test in this file).
 *
 * Also installs the pre-push hook (pre-push-hook-install.mjs's own
 * `applyInstall`) so this fixture represents a fully-set-up repository --
 * since commit f225bc23 the preflight reports PRE_PUSH_HOOK_NOT_INSTALLED_STATUS
 * for a repo with no hook installed, which is not what these multi-session
 * descriptor tests are about.
 */
function buildConcurrencyRepoFixture() {
  const gitRoot = realpathSync(mkdtempSync(join(tmpdir(), "pipeline-start-preflight-concurrency-")));
  const git = (args) => execFileSync("git", args, { cwd: gitRoot, stdio: ["ignore", "pipe", "pipe"] });
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  writeFileSync(join(gitRoot, "README.md"), "fixture\n");
  git(["add", "-A"]);
  git(["commit", "--quiet", "-m", "fixture"]);
  const install = applyInstall({ rootDir: gitRoot });
  if (install.status !== "installed") {
    throw new Error(`buildConcurrencyRepoFixture: pre-push hook install failed (${JSON.stringify(install)})`);
  }
  return gitRoot;
}

test("PHX-WP-AAC01-MULTISESSION: another session's LIVE descriptor surfaces a typed same-repo warning; status/nextAction never change", {
  skip: process.platform !== "linux" ? OWNER_RUNTIME_LINUX_ONLY_SKIP_REASON : false,
}, () => {
  const gitRoot = buildConcurrencyRepoFixture();
  try {
    const mine = startSessionDescriptor(gitRoot, {
      sessionId: "session-this-one",
      ownerNonce: "owner-nonce-mine-0000000001",
    });
    const preflightOptions = {
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd: gitRoot,
      currentSessionId: mine.sessionId,
      checkCloneProvisioningFn: readyCloneProvisioning,
    };

    const beforeOther = preflight(preflightOptions);
    assert.equal(beforeOther.concurrentSessionWarning, null, "only this session's own descriptor is registered so far");
    assert.equal(beforeOther.status, "ready");

    const other = startSessionDescriptor(gitRoot, {
      sessionId: "session-another-live",
      ownerNonce: "owner-nonce-other-0000000001",
    });
    const afterOther = preflight(preflightOptions);
    assert.deepEqual(afterOther.concurrentSessionWarning, {
      schema: CONCURRENT_SESSION_WARNING_SCHEMA,
      sessionId: other.sessionId,
      descriptorSha256: other.descriptorSha256,
      status: "live",
    });
    assert.equal(JSON.stringify(afterOther.concurrentSessionWarning).includes(other.ownerNonce), false,
      "the warning must never leak the other session's owner nonce");

    // The warning is informational only: every other decision field of the
    // preflight result stays identical between the warning-absent and the
    // warning-present run (bootstrapPayload's own size/digest measurement is
    // deliberately excluded from this comparison -- it mechanically reflects
    // the serialized size of the whole payload, including this new field's
    // value, by design; that is not a decision output).
    for (const key of [
      "schema", "status", "version", "installedVersion", "installedSource",
      "executionBoundary", "pluginRoot", "handoff",
    ]) {
      assert.deepEqual(afterOther[key], beforeOther[key], `field ${key} must stay identical`);
    }
    assert.deepEqual(afterOther.nextAction, beforeOther.nextAction);
    assert.deepEqual(afterOther.rulesetSource, beforeOther.rulesetSource);
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
});

test("PHX-WP-AAC01-MULTISESSION: not-live, reused, unavailable, and unobserved descriptors never trigger the warning", {
  skip: process.platform !== "linux" ? OWNER_RUNTIME_LINUX_ONLY_SKIP_REASON : false,
}, () => {
  const gitRoot = buildConcurrencyRepoFixture();
  try {
    const mine = startSessionDescriptor(gitRoot, {
      sessionId: "session-this-one-negative",
      ownerNonce: "owner-nonce-mine-0000000002",
    });

    // not-live: a syntactically valid ownerRuntime whose pid has no running
    // process -- inspectSessionOwnerRuntime's status is derived purely from
    // process.kill(pid, 0) at inspection time, so this does not require ever
    // having run a real process at that pid.
    const notLive = startSessionDescriptor(gitRoot, {
      sessionId: "session-not-live",
      ownerNonce: "owner-nonce-not-live-00000001",
    });
    const notLiveDescriptor = JSON.parse(readFileSync(notLive.path, "utf8"));
    notLiveDescriptor.ownerRuntime = { schema: "pipeline.session-owner-runtime.v1", pid: 999999999, processStartId: "1" };
    writeFileSync(notLive.path, `${JSON.stringify(notLiveDescriptor, null, 2)}\n`, { mode: 0o600 });

    // reused: a real still-live pid (this test process), but a recorded
    // processStartId that no longer matches -- same technique as
    // worktree-lifecycle.test.mjs's own "D0 session owner runtime status" check.
    const reused = startSessionDescriptor(gitRoot, {
      sessionId: "session-reused",
      ownerNonce: "owner-nonce-reused-000000001",
    });
    const reusedDescriptor = JSON.parse(readFileSync(reused.path, "utf8"));
    reusedDescriptor.ownerRuntime.processStartId = `${Number(reusedDescriptor.ownerRuntime.processStartId) + 1}`;
    writeFileSync(reused.path, `${JSON.stringify(reusedDescriptor, null, 2)}\n`, { mode: 0o600 });

    // unavailable: registered with a pid that never resolves to a running process.
    startSessionDescriptor(gitRoot, {
      sessionId: "session-unavailable",
      ownerNonce: "owner-nonce-unavailable-0000001",
      ownerPid: -1,
    });

    // unobserved: a legacy v1 descriptor, deliberately never guessed dead.
    const legacy = startSessionDescriptor(gitRoot, {
      sessionId: "session-unobserved",
      ownerNonce: "owner-nonce-unobserved-0000001",
    });
    const legacyDescriptor = JSON.parse(readFileSync(legacy.path, "utf8"));
    delete legacyDescriptor.ownerRuntime;
    legacyDescriptor.schema = "pipeline.session-descriptor.v1";
    writeFileSync(legacy.path, `${JSON.stringify(legacyDescriptor, null, 2)}\n`, { mode: 0o600 });

    const result = preflight({
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd: gitRoot,
      currentSessionId: mine.sessionId,
    });
    assert.equal(result.concurrentSessionWarning, null,
      "not-live/reused/unavailable/unobserved descriptors must never be treated as a live concurrent session");
    assert.equal(result.status, "ready");
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
});

// Runs on EVERY host: a descriptor whose ownerRuntime is null (what a non-Linux host registers, and
// what a Linux host registers for an unresolvable owner pid) is inconclusive evidence. It must never
// surface as a live concurrent session, and it must change nothing else in the preflight result.
// The null is written explicitly, so the case does not depend on which host produced the descriptor.
test("PHX-WP-AAC01-MULTISESSION: a descriptor with a null ownerRuntime never warns; status/nextAction never change", () => {
  const gitRoot = buildConcurrencyRepoFixture();
  try {
    const mine = startSessionDescriptor(gitRoot, {
      sessionId: "session-this-one-null-runtime",
      ownerNonce: "owner-nonce-mine-0000000003",
    });
    const preflightOptions = {
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd: gitRoot,
      currentSessionId: mine.sessionId,
      checkCloneProvisioningFn: readyCloneProvisioning,
    };
    const beforeOther = preflight(preflightOptions);
    assert.equal(beforeOther.concurrentSessionWarning, null, "only this session's own descriptor is registered so far");
    assert.equal(beforeOther.status, "ready");

    const other = startSessionDescriptor(gitRoot, {
      sessionId: "session-null-owner-runtime",
      ownerNonce: "owner-nonce-null-runtime-000001",
    });
    const otherDescriptor = JSON.parse(readFileSync(other.path, "utf8"));
    otherDescriptor.ownerRuntime = null;
    writeFileSync(other.path, `${JSON.stringify(otherDescriptor, null, 2)}\n`, { mode: 0o600 });
    assert.equal(JSON.parse(readFileSync(other.path, "utf8")).ownerRuntime, null,
      "the fixture really carries a null ownerRuntime on this host");

    const afterOther = preflight(preflightOptions);
    assert.equal(afterOther.concurrentSessionWarning, null,
      "an unavailable owner runtime must never be treated as a live concurrent session");
    assert.equal(afterOther.status, "ready");
    assert.equal(afterOther.status, beforeOther.status);
    assert.deepEqual(afterOther.nextAction, beforeOther.nextAction);
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
});

test("PHX-WP-AAC01-MULTISESSION: a repository root with no registered descriptors at all never warns and never throws", () => {
  const gitRoot = buildConcurrencyRepoFixture();
  try {
    const result = preflight({
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd: gitRoot,
    });
    assert.equal(result.concurrentSessionWarning, null);
    assert.equal(result.status, "ready");
  } finally {
    rmSync(gitRoot, { recursive: true, force: true });
  }
});

test("PHX-WP-AAC01-MULTISESSION: an unresolvable cwd (no repository at all) degrades to no warning, never throws", () => {
  const result = preflight({
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    cwd: ROOT_NOT_A_REPOSITORY,
  });
  assert.equal(result.concurrentSessionWarning, null);
  assert.equal(result.status, "ready");
});
test("observeDutyNotRuntimeLive reports in-force when roots are identical or match", () => {
  const base = mkdtempSync(join(tmpdir(), "duty-live-test-"));
  try {
    const rootA = join(base, "a");
    const rootB = join(base, "b");
    mkdirSync(join(rootA, "agents"), { recursive: true });
    mkdirSync(join(rootB, "agents"), { recursive: true });
    writeFileSync(join(rootA, "agents", "critic.md"), "# Critic\n");
    writeFileSync(join(rootB, "agents", "critic.md"), "# Critic\n");

    const same = observeDutyNotRuntimeLive({ checkoutPluginRoot: rootA, installedPluginRoot: rootA });
    assert.equal(same.status, "in-force");

    const matching = observeDutyNotRuntimeLive({ checkoutPluginRoot: rootA, installedPluginRoot: rootB });
    assert.equal(matching.status, "in-force");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("observeDutyNotRuntimeLive recognizes two paths to one physical plugin root", (t) => {
  const base = mkdtempSync(join(tmpdir(), "duty-live-alias-"));
  try {
    const physicalRoot = join(base, "physical");
    const aliasRoot = join(base, "alias");
    mkdirSync(physicalRoot);
    if (!symlinkOrSkip(t, physicalRoot, aliasRoot, "dir")) return;
    const result = observeDutyNotRuntimeLive({
      checkoutPluginRoot: physicalRoot,
      installedPluginRoot: aliasRoot,
      read: () => { throw new Error("one physical root must not be read as two copies"); },
    });
    assert.deepEqual(result, { status: "in-force" });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("observeDutyNotRuntimeLive reports differing and lists differing files when modified", () => {
  const base = mkdtempSync(join(tmpdir(), "duty-live-diff-"));
  try {
    const checkoutRoot = join(base, "checkout");
    const installedRoot = join(base, "installed");
    mkdirSync(join(checkoutRoot, "agents"), { recursive: true });
    mkdirSync(join(installedRoot, "agents"), { recursive: true });
    writeFileSync(join(checkoutRoot, "agents", "critic.md"), "# Critic with route precheck\n");
    writeFileSync(join(installedRoot, "agents", "critic.md"), "# Old critic\n");

    const diff = observeDutyNotRuntimeLive({ checkoutPluginRoot: checkoutRoot, installedPluginRoot: installedRoot });
    assert.equal(diff.status, "differing");
    assert.equal(diff.diagnostic, "DUTY-NOT-RUNTIME-LIVE");
    assert.deepEqual(diff.differingFiles, ["agents/critic.md"]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("observeDutyNotRuntimeLive reports not-applicable when roots are missing or null", () => {
  assert.equal(observeDutyNotRuntimeLive({ checkoutPluginRoot: null, installedPluginRoot: null }).status, "not-applicable");
  assert.equal(observeDutyNotRuntimeLive({ checkoutPluginRoot: "/non/existent/a", installedPluginRoot: "/non/existent/b" }).status, "not-applicable");
});

test("NVA-B8-11: gitless Claude recovery references survive a skill-only installation", () => {
  const sourceSkill = fileURLToPath(new URL("../skills/pipeline-start/", import.meta.url));
  const base = mkdtempSync(join(tmpdir(), "pipeline-start-skill-only-"));
  const installedSkill = join(base, "skills", "pipeline-start");
  try {
    cpSync(sourceSkill, installedSkill, { recursive: true });
    const skill = readFileSync(join(installedSkill, "SKILL.md"), "utf8");
    const references = new Set(Array.from(
      skill.matchAll(/references\/[A-Za-z0-9._/-]+\.md/gu),
      (match) => match[0],
    ));
    assert.ok(references.size >= 15, "the installed skill's reference inventory must be checked, not one hardcoded link");
    for (const reference of references) {
      assert.equal(existsSync(join(installedSkill, reference)), true, reference);
    }
    const recovery = readFileSync(join(installedSkill, "references/local-plugin-attestation.md"), "utf8");
    assert.match(skill, /Claude or Antigravity `plugin-attestation-required` result with no\s+`nextAction`, stop and load `references\/local-plugin-attestation\.md`/u);
    assert.match(recovery, /A missing\s+`nextAction` is deliberate/u);
    assert.match(recovery, /gitless Claude cache or copied marketplace tree cannot recover\s+its clean Git source from the registry, so it returns\s+`plugin-attestation-required` with `nextAction: null`/u);
    assert.doesNotMatch(recovery, /(?:^|\s)(?:docs|specs|architecture)\//mu,
      "the isolated installed skill must not depend on an unavailable repository-root document");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// AM-W-T2 (Critic AM-D1, dispatcher rulings 50 and 55; design note agy-snapshot-central-2026-10-08 sections 3-4): pins that the
// start preflight is a caller of observeAgyStartHint. Test-only; the structural pin is expected RED until the AM-W wiring slice
// lands, and the behaviour cases are todo until that slice exposes an injectable seam (the real agy CLI and the real home are
// never touched). observeAgyStartHint is defined in lib/agy-start-hint.mjs; the central refresh module is accepted as an
// equivalent import source in case the wiring slice re-exports it there.
function amW2CodeOf(url) {
  return readFileSync(url, "utf8").split(/\r?\n/u).filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
}

test("AM-W-T2: pipeline-start-preflight.mjs imports observeAgyStartHint and calls it (structural stand-in)", () => {
  const code = amW2CodeOf(new URL("./pipeline-start-preflight.mjs", import.meta.url));
  assert.match(code, /import\s*\{[^}]*\bobserveAgyStartHint\b[^}]*\}\s*from\s*["']\.\.\/lib\/(?:agy-start-hint|agy-central-refresh)\.mjs["']/u);
  assert.match(code, /\bobserveAgyStartHint\s*\(/u);
});

test("AM-W-T2: a governed-but-not-loaded agy workspace surfaces the agy hint in the preflight output", async () => { const seen = []; const hint = { governed: true, loaded: { status: "stale" } };
  assert.deepEqual(await observeAgyStartHintField({ observeHint: async (args) => { seen.push(args); return hint; }, cwd: "/fixture/workspace", configRoot: "/fixture/config", loadedPluginRoot: "/fixture/plugin" }), hint);
  assert.deepEqual(seen, [{ workspaceRoot: "/fixture/workspace", configRoot: "/fixture/config", loadedPluginRoot: "/fixture/plugin" }]); });

test("AM-W-T2: a governed-and-loaded or an ungoverned agy workspace adds no agy hint to the preflight output", async () => { const run = (hint) => observeAgyStartHintField({ observeHint: async () => hint, cwd: "/fixture/workspace", configRoot: "/fixture/config", loadedPluginRoot: "/fixture/plugin" });
  assert.equal(await run({ governed: true, loaded: { status: "current" } }), null); assert.equal(await run({ governed: false, loaded: { status: "stale" } }), null);
  assert.equal(await observeAgyStartHintField({ observeHint: async () => { throw new Error("agy unavailable"); }, cwd: "/fixture/workspace", configRoot: "/fixture/config", loadedPluginRoot: "/fixture/plugin" }), null); });

// K139-MP04-READBACK (PO decision 2026-10-23, batch 7 row 8): the Elephant preflight line carries a
// sanctioned set/unset readback of CLAUDE_CODE_SUBAGENT_MODEL (MP-04). Presence only: the value, and
// any prefix of it, never reaches the output; no other variable is read.
const MP04_VARIABLE = "CLAUDE_CODE_SUBAGENT_MODEL";
const MP04_VALUE_SENTINEL = "k139-sentinel-model-value-7f3a91";
const MP04_UNRELATED_VARIABLE = "K139_UNRELATED_SENTINEL_VARIABLE";
const MP04_UNRELATED_SENTINEL = "k139-sentinel-unrelated-value-c2d845";

function observeSubagentModelEnvOrFail() {
  assert.equal(typeof preflightModule.observeSubagentModelEnv, "function", "observeSubagentModelEnv must be exported");
  return preflightModule.observeSubagentModelEnv;
}

function runPreflightProcess(extraEnv, extraArgs = [], { cwd: fixedCwd } = {}) {
  const cwd = fixedCwd ?? mkdtempSync(join(tmpdir(), "k139-mp04-"));
  try {
    const env = { PATH: process.env.PATH ?? "", HOME: cwd, ...extraEnv };
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./pipeline-start-preflight.mjs", import.meta.url)), ...extraArgs], { cwd, env, encoding: "utf8", timeout: 120000 });
    const stdoutLines = run.stdout.split("\n").filter((line) => line !== "");
    assert.equal(stdoutLines.length, 1, "the preflight writes exactly one compact stdout line");
    return { stdout: run.stdout, stderr: run.stderr, line: JSON.parse(stdoutLines[0]) };
  } finally {
    if (fixedCwd === undefined) rmSync(cwd, { recursive: true, force: true });
  }
}

test("K139 MP-04 readback: an absent variable reads unset, any present value reads set, and the status is the only field", () => {
  const observe = observeSubagentModelEnvOrFail();
  assert.deepEqual(observe({ env: {} }), { status: "unset" });
  assert.deepEqual(observe({ env: { [MP04_VARIABLE]: MP04_VALUE_SENTINEL } }), { status: "set" });
  assert.deepEqual(observe({ env: { [MP04_VARIABLE]: "" } }), { status: "set" });
  assert.deepEqual(observe({ env: { [MP04_UNRELATED_VARIABLE]: MP04_UNRELATED_SENTINEL } }), { status: "unset" });
  assert.equal(JSON.stringify(observe({ env: { [MP04_VARIABLE]: MP04_VALUE_SENTINEL } })).includes(MP04_VALUE_SENTINEL), false);
});

test("K139 MP-04 readback: only the one named variable is touched, no enumeration and no unrelated read", () => {
  const observe = observeSubagentModelEnvOrFail();
  for (const present of [true, false]) {
    const touched = [];
    const target = present ? { [MP04_VARIABLE]: MP04_VALUE_SENTINEL, [MP04_UNRELATED_VARIABLE]: MP04_UNRELATED_SENTINEL } : { [MP04_UNRELATED_VARIABLE]: MP04_UNRELATED_SENTINEL };
    const env = new Proxy(target, {
      get(object, key, receiver) { touched.push(["get", String(key)]); return Reflect.get(object, key, receiver); },
      has(object, key) { touched.push(["has", String(key)]); return Reflect.has(object, key); },
      ownKeys(object) { touched.push(["ownKeys", ""]); return Reflect.ownKeys(object); },
      getOwnPropertyDescriptor(object, key) { touched.push(["getOwnPropertyDescriptor", String(key)]); return Reflect.getOwnPropertyDescriptor(object, key); },
    });
    const result = observe({ env });
    assert.deepEqual(result, { status: present ? "set" : "unset" });
    assert.ok(touched.length > 0, "the named variable is actually consulted");
    assert.equal(touched.some(([trap]) => trap === "ownKeys"), false, "the environment is never enumerated");
    assert.deepEqual(touched.filter(([, key]) => key !== "" && key !== MP04_VARIABLE), [], "no variable other than the named one is consulted");
  }
});

test("the real preflight line carries the observation governance status, so the bootstrap needs no separate command", () => {
  const line = runPreflightProcess({}).line;
  assert.equal(line.observationGovernance.schema, "pipeline.observation-governance-bootstrap.v1");
  assert.ok(["not-applicable", "required", "failed"].includes(line.observationGovernance.status), JSON.stringify(line.observationGovernance));
});

test("K139 MP-04 readback: the real preflight line carries subagentModelEnv unset, and never the value or an unrelated variable", () => {
  const { stdout, stderr, line } = runPreflightProcess({ [MP04_UNRELATED_VARIABLE]: MP04_UNRELATED_SENTINEL });
  assert.deepEqual(line.subagentModelEnv, { status: "unset" });
  for (const text of [stdout, stderr]) assert.equal(text.includes(MP04_UNRELATED_SENTINEL), false);
});

test("K139 MP-04 readback: with the variable set the real preflight line reads set and the serialized output never contains the value or a prefix of it", () => {
  const { stdout, stderr, line } = runPreflightProcess({ [MP04_VARIABLE]: MP04_VALUE_SENTINEL, [MP04_UNRELATED_VARIABLE]: MP04_UNRELATED_SENTINEL });
  assert.deepEqual(line.subagentModelEnv, { status: "set" });
  for (const text of [stdout, stderr]) {
    assert.equal(text.includes(MP04_VALUE_SENTINEL), false);
    assert.equal(text.includes(MP04_VALUE_SENTINEL.slice(0, 8)), false);
    assert.equal(text.includes(MP04_UNRELATED_SENTINEL), false);
  }
});

test("C27 EL-36 readback: the Elephant's preflight line shows the --by name recorded for this machine, or absent; a Goldfish or Critic line does not carry it", () => {
  const home = mkdtempSync(join(tmpdir(), "c27-operator-label-"));
  try {
    assert.deepEqual(runPreflightProcess({ HOME: home, USERPROFILE: home }).line.operatorLabel, { status: "absent" });
    mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
    writeFileSync(join(home, ".agent-pipeline", "machine.json"), `${JSON.stringify({ schema: "pipeline.machine-plane.v1", poKeyDirectory: null, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, operatorLabel: "Alex", updatedAt: "2026-11-10T00:00:00.000Z" })}\n`);
    assert.deepEqual(runPreflightProcess({ HOME: home, USERPROFILE: home }, ["--role", "elephant"]).line.operatorLabel, { status: "recorded", label: "Alex" });
    for (const role of ["goldfish", "critic"]) assert.equal(Object.hasOwn(runPreflightProcess({ HOME: home, USERPROFILE: home }, ["--role", role]).line, "operatorLabel"), false, role);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("K139 MP-04 readback: the readback is the Elephant's duty, a Goldfish or Critic preflight line does not carry it", () => {
  for (const role of ["goldfish", "critic"]) {
    const { line } = runPreflightProcess({ [MP04_VARIABLE]: MP04_VALUE_SENTINEL }, ["--role", role]);
    assert.equal(Object.hasOwn(line, "subagentModelEnv"), false, role);
  }
  assert.deepEqual(runPreflightProcess({ [MP04_VARIABLE]: MP04_VALUE_SENTINEL }, ["--role", "elephant"]).line.subagentModelEnv, { status: "set" });
});

// G20-45: the question the Pipeline renders for the inactive project names every agent step the "yes" covers (and what it does not).
test("G20-45: the pipeline-governance-inactive result carries the consent question with the full scope and the record command", async () => {
  const { ONBOARDING_CONSENT_COVERED_STEPS, ONBOARDING_CONSENT_NOT_COVERED } = await import("../lib/onboarding-consent-scope.mjs");
  const result = preflight({
    cwd: ROOT_CURRENT,
    observeGovernanceScopeFn: ({ rootDir }) => ({ schema: "pipeline.governance-scope.v1", state: "inactive", root: rootDir, scopeKey: "b".repeat(64), repositoryKind: "git", provenance: { kind: "none", refs: [] }, diagnostics: [], requiresEnforcement: false, hintAllowed: true }),
  });
  assert.equal(result.status, "pipeline-governance-inactive");
  const question = result.consentQuestion;
  assert.equal(question.schema, "pipeline.onboarding-consent-question.v1");
  assert.equal(question.language, "en");
  // C30-1: a step shown as a lead line with sub-bullets (the tool check) names its parts instead of one sentence.
  for (const step of ONBOARDING_CONSENT_COVERED_STEPS) for (const part of step.bullets === undefined ? [step.en] : [step.bullets.en.lead, step.bullets.en.tail, ...step.bullets.en.items]) assert.ok(question.text.includes(part), `${step.id}: ${part}`);
  for (const step of ONBOARDING_CONSENT_NOT_COVERED) assert.ok(question.text.includes(step.en), step.id);
  assert.ok(question.textByLanguage.de.includes(ONBOARDING_CONSENT_COVERED_STEPS[0].de));
  const record = result.consentRecordAction;
  assert.equal(record.kind, "command");
  assert.deepEqual(record.argv.slice(1, 7), ["record", "--root", ROOT_CURRENT, "--session-id", "onboarding", "--answer"]);
  assert.ok(record.argv[0].endsWith(join("scripts", "onboarding-consent-mark.mjs")), record.argv[0]);
  assert.ok(record.argv.includes("--quote"));
  assert.equal(record.mutation, true);
  assert.equal(record.requiresConfirmation, false);
  assert.match(record.guidance, /once the first onboarding apply \(the portable seed\) has completed/u);
  assert.match(record.guidance, /verbatim, never paraphrased/u);
  // The existing guided onboarding action is unchanged.
  assert.ok(result.nextAction.argv[0].endsWith(join("scripts", "onboarding-init.mjs")));
  assert.deepEqual(result.nextAction.argv.slice(1, 4), ["--root", ROOT_CURRENT, "--runner"]);
  assert.equal(result.nextAction.mutation, false);
  assert.equal(result.nextAction.requiresConfirmation, false);
});

// C73 S12 (AC-264, PO 2026-11-30, Codex greenfield): after "nein nicht installieren" the agent refused to build anything, because the only decline
// text ("A decline is recorded with --answer no") sat inside the yes-path guidance and nothing said that work then goes on natively.
test("C73-S12: the inactive result prints declineRecordAction beside consentRecordAction, and both guidances say a decline means native work", () => {
  const result = preflight({
    cwd: ROOT_CURRENT,
    observeGovernanceScopeFn: ({ rootDir }) => ({ schema: "pipeline.governance-scope.v1", state: "inactive", root: rootDir, scopeKey: "b".repeat(64), repositoryKind: "git", provenance: { kind: "none", refs: [] }, diagnostics: [], requiresEnforcement: false, hintAllowed: true }),
  });
  assert.equal(result.status, "pipeline-governance-inactive");
  const decline = result.declineRecordAction;
  assert.ok(decline, "a separate decline command is printed");
  assert.equal(decline.kind, "command");
  assert.deepEqual(decline.argv.slice(1, 10), ["record", "--root", ROOT_CURRENT, "--session-id", "onboarding", "--answer", "no", "--quote", "<the-user-answer-verbatim>"]);
  assert.ok(decline.argv[0].endsWith(join("scripts", "onboarding-consent-mark.mjs")), decline.argv[0]);
  assert.equal(decline.mutation, true);
  assert.equal(decline.requiresConfirmation, false);
  assert.deepEqual(decline.expected, { schema: "pipeline.onboarding-consent-mark.v2", answer: "no" });
  assert.match(decline.guidance, /the user's task natively at once/u);
  assert.match(decline.guidance, /no Pipeline gate, no Goldfish, no question again/u);
  assert.match(decline.guidance, /word for word/u);
  assert.equal(result.consentRecordAction.argv.includes("no"), false, "the yes command stays the yes command");
  assert.doesNotMatch(result.consentRecordAction.guidance, /leaves the project inactive/u);
  assert.match(result.consentRecordAction.guidance, /declineRecordAction/u);
});

test("C73-S12: after the printed decline command ran, the next preflight reports declined with no onboarding offer and says to work natively", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c73-s12-decline-")));
  try {
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const first = preflight({ cwd: root, observeGovernanceScopeFn: observeRealGovernanceScope });
    assert.equal(first.status, "pipeline-governance-inactive");
    assert.ok(first.declineRecordAction, "the printed decline command exists");
    const argv = first.declineRecordAction.argv.map((entry) => (entry === "<the-user-answer-verbatim>" ? "nein nicht installieren" : entry));
    const run = spawnSync(first.declineRecordAction.executable, argv, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const second = preflight({ cwd: root, observeGovernanceScopeFn: observeRealGovernanceScope });
    assert.equal(second.status, "pipeline-governance-declined");
    assert.equal(second.nextAction, null);
    for (const key of ["consentQuestion", "consentRecordAction", "declineRecordAction"]) assert.equal(Object.hasOwn(second, key), false, key);
    assert.equal(second.pipelineWorkPerformed, false);
    assert.match(second.guidance, /natively/u);
    assert.equal(existsSync(join(root, ".claude")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C31-B10 (L19, AC-112): a worktree-isolated dispatch starts from refs/remotes/origin/HEAD, not from HEAD. The preflight says so,
// read-only, only when that ref exists and points at another commit than HEAD. Absent ref, equal commit or any git fault: nothing.
function buildOriginHeadFixture({ originHead }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c31-b10-origin-head-")));
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  git(["commit", "--quiet", "--allow-empty", "-m", "first"]);
  const older = git(["rev-parse", "HEAD"]);
  git(["commit", "--quiet", "--allow-empty", "-m", "second"]);
  const head = git(["rev-parse", "HEAD"]);
  if (originHead !== "absent") {
    git(["remote", "add", "origin", "https://example.invalid/fixture.git"]);
    git(["update-ref", "refs/remotes/origin/main", originHead === "stale" ? older : head]);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  }
  return { root, git, older, head };
}

test("C31-B10: a stale refs/remotes/origin/HEAD yields one read-only notice naming the ref, the worktree start and the repair", () => {
  const { root, git, older, head } = buildOriginHeadFixture({ originHead: "stale" });
  try {
    const before = git(["for-each-ref", "--format=%(refname) %(objectname)"]);
    const notice = preflightModule.observeOriginHeadNotice({ rootDir: root });
    assert.equal(typeof notice, "string");
    assert.match(notice, /refs\/remotes\/origin\/HEAD/u);
    assert.ok(notice.includes(older.slice(0, 7)) && notice.includes(head.slice(0, 7)), notice);
    assert.match(notice, /worktree-isolated dispatches start from (?:it|that ref)/u);
    assert.ok(notice.includes("git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/<branch>"), notice);
    assert.ok(notice.includes("git remote set-head origin <branch>"), notice);
    assert.ok(Buffer.byteLength(notice) <= 600, `one short sentence, ${Buffer.byteLength(notice)} bytes`);
    assert.equal(git(["for-each-ref", "--format=%(refname) %(objectname)"]), before, "detection never changes a ref");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C31-B10: origin/HEAD equal to HEAD, no origin at all, a non-git directory and a git fault print no notice", () => {
  const equal = buildOriginHeadFixture({ originHead: "equal" });
  const absent = buildOriginHeadFixture({ originHead: "absent" });
  const plain = mkdtempSync(join(tmpdir(), "c31-b10-no-git-"));
  try {
    assert.equal(preflightModule.observeOriginHeadNotice({ rootDir: equal.root }), null);
    assert.equal(preflightModule.observeOriginHeadNotice({ rootDir: absent.root }), null);
    assert.equal(preflightModule.observeOriginHeadNotice({ rootDir: plain }), null);
    const stale = buildOriginHeadFixture({ originHead: "stale" });
    try {
      assert.equal(preflightModule.observeOriginHeadNotice({ rootDir: stale.root, run: () => null }), null);
      assert.equal(preflightModule.observeOriginHeadNotice({ rootDir: stale.root, run: () => { throw new Error("git unavailable"); } }), null);
    } finally { rmSync(stale.root, { recursive: true, force: true }); }
  } finally {
    rmSync(equal.root, { recursive: true, force: true });
    rmSync(absent.root, { recursive: true, force: true });
    rmSync(plain, { recursive: true, force: true });
  }
});

test("C31-B10: the printed preflight line carries the notice only for a stale origin/HEAD, within its budget, and the status never changes", () => {
  const stale = buildOriginHeadFixture({ originHead: "stale" });
  const equal = buildOriginHeadFixture({ originHead: "equal" });
  const absent = buildOriginHeadFixture({ originHead: "absent" });
  try {
    const withNotice = runPreflightProcess({}, [], { cwd: stale.root });
    const equalRun = runPreflightProcess({}, [], { cwd: equal.root });
    const absentRun = runPreflightProcess({}, [], { cwd: absent.root });
    assert.equal(typeof withNotice.line.originHeadNotice, "string");
    assert.match(withNotice.line.originHeadNotice, /refs\/remotes\/origin\/HEAD/u);
    assert.equal(Object.hasOwn(equalRun.line, "originHeadNotice"), false);
    assert.equal(Object.hasOwn(absentRun.line, "originHeadNotice"), false);
    assert.equal(withNotice.line.status, equalRun.line.status, "the notice changes no status");
    assert.equal(withNotice.line.status, absentRun.line.status);
    assert.equal(withNotice.line.printedPayload.withinBudget, true);
  } finally {
    for (const fixture of [stale, equal, absent]) rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("C34-A1: checkout-invoked Antigravity preflight rebinds to a current registered runner view and never emits a gitless runner-view install-agy.mjs action", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "c34-a1-agy-checkout-")));
  try {
    const repo = join(base, "repo");
    const checkoutPluginRoot = join(repo, "plugins", "pipeline-core");
    const runnerViewRoot = join(base, "agy-runner-view", "view-1234");
    mkdirSync(join(checkoutPluginRoot, "scripts"), { recursive: true });
    mkdirSync(join(runnerViewRoot, "scripts"), { recursive: true });
    writeFileSync(join(checkoutPluginRoot, "scripts", "pipeline-start-preflight.mjs"), "// checkout preflight\n");
    writeFileSync(join(runnerViewRoot, "scripts", "pipeline-start-preflight.mjs"), "// view preflight\n");
    execFileSync("git", ["init", "--quiet", repo], { stdio: "ignore" });
    const checkoutScriptUrl = new URL(`file://${checkoutPluginRoot}/scripts/pipeline-start-preflight.mjs`).href;

    const rebound = preflight({
      env: { ANTIGRAVITY_AGENT: "1" },
      cwd: repo,
      scriptUrl: checkoutScriptUrl,
      pluginList: () => JSON.stringify({ installed: [{ name: "agent-pipeline-core", version: "0.7.0", source: "local-development" }] }),
      read: () => JSON.stringify({ name: "agent-pipeline-core", version: "0.7.0" }),
      observeAntigravityHardEnforcementFn: () => ({ observed: true }),
      observeAntigravityLoadedTopologyFn: ({ loadedPluginRoot }) => loadedPluginRoot === runnerViewRoot
        ? { status: "current", loadedKind: "registered-source", loadedPluginRoot: runnerViewRoot, sourcePluginRoot: runnerViewRoot }
        : { status: "refresh-required", loadedKind: "unknown", loadedPluginRoot, sourcePluginRoot: runnerViewRoot },
      verifyLocalInstalledPluginReceiptFn: () => ({ schema: "pipeline.installed-plugin-attestation-verification.v1", status: "verified", reasonCodes: [] }),
    });
    assert.equal(rebound.status, "ready");
    assert.equal(rebound.pluginRoot, runnerViewRoot);

    const staleView = preflight({
      env: { ANTIGRAVITY_AGENT: "1" },
      cwd: repo,
      scriptUrl: checkoutScriptUrl,
      pluginList: () => JSON.stringify({ installed: [{ name: "agent-pipeline-core", version: "0.7.0", source: "local-development" }] }),
      read: () => JSON.stringify({ name: "agent-pipeline-core", version: "0.7.0" }),
      observeAntigravityHardEnforcementFn: () => ({ observed: true }),
      observeAntigravityLoadedTopologyFn: ({ loadedPluginRoot }) => ({
        status: "refresh-required",
        loadedKind: loadedPluginRoot === runnerViewRoot ? "registered-source" : "unknown",
        loadedPluginRoot,
        sourcePluginRoot: runnerViewRoot,
      }),
    });
    assert.equal(staleView.status, "antigravity-topology-refresh-required");
    assert.equal(staleView.nextAction.argv[0], join(checkoutPluginRoot, "install-agy.mjs"), "never points at the gitless runner-view install-agy.mjs");

    const hintWhenViewCurrent = await preflightModule.observeAgyStartHintField({
      cwd: repo,
      loadedPluginRoot: checkoutPluginRoot,
      observeHint: async ({ loadedPluginRoot }) => ({
        governed: true,
        loaded: loadedPluginRoot === runnerViewRoot
          ? { status: "current", loadedKind: "registered-source", sourcePluginRoot: runnerViewRoot }
          : { status: "refresh-required", loadedKind: "unknown", sourcePluginRoot: runnerViewRoot },
      }),
    });
    assert.equal(hintWhenViewCurrent, null);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("C59: cross-version reinstall after project-uninstall upgrades older V3 pipeline.user.yaml, adds new runtime targets, restores state, surfaces preflight nextAction, and re-enrolls governance", async () => {
  const { fixture: projectUninstallFixture } = await import("../lib/project-uninstall.fixture.mjs");
  const { observeGovernanceScope } = await import("../lib/governance-scope.mjs");
  const { validatePipelineUserV3 } = await import("../lib/runner-profiles-v3.mjs");
  const { parseYaml } = await import("../lib/yaml-lite.mjs");
  const {
    inspectProjectOnboardingV3,
    planProjectOnboardingReinstall,
    applyProjectOnboardingReinstall,
  } = await import("../lib/project-onboarding-v3.mjs");

  const cleanups = [];
  const f = projectUninstallFixture({ after: (run) => cleanups.push(run) }, { hooks: false, runners: ["claude", "codex", "antigravity"] });
  const root = realpathSync(f.root);
  try {
    // 1. Seed tracked project/pipeline-state.json with closedFeatures prior to uninstall.
    const stateBefore = `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: null,
      planApproved: false,
      closedFeatures: [{ id: "c59-prior-feature", closedAt: "2026-10-12T00:00:00.000Z" }],
    })}\n`;
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline-state.json"), stateBefore);

    // 2. Simulate an older plugin build that did NOT yet emit .codex/agents/critic-high-risk.toml before uninstall.
    const highRiskToml = join(root, ".codex", "agents", "critic-high-risk.toml");
    assert.equal(existsSync(highRiskToml), true);
    rmSync(highRiskToml, { force: true });

    // 3. Uninstall via project-uninstall (records journal without critic-high-risk.toml and declines governance).
    const uninstallPlan = f.controller.plan({ rootDir: root });
    assert.deepEqual(uninstallPlan.conflicts, []);
    const uninstalled = f.controller.apply(uninstallPlan, { activate: true, planSha256: uninstallPlan.planSha256 });
    assert.equal(uninstalled.status, "uninstalled");
    assert.equal(observeGovernanceScope({ rootDir: root }).state, "declined");
    assert.equal(existsSync(join(root, "project", "pipeline-state.json")), false);

    // 4. Simulate plugin upgrade drift in pipeline.user.yaml: stale core_registry_sha256 + retired Antigravity advisory/profile models.
    const sourcePath = join(root, "pipeline.user.yaml");
    const originalYaml = readFileSync(sourcePath, "utf8");
    const driftedYaml = `core_registry_sha256: ${"0".repeat(64)}\n${originalYaml}`
      .replace(/(advisory:[\s\S]*?antigravity:\n\s+selector:\n\s+kind:\s+)"?alias"?\n(\s+value:\s+)"?pro"?/u, '$1"model-id"\n$2"gemini-3.1-pro-high"')
      .replace(/(epic:\n\s+design_phase:[\s\S]*?antigravity:\n\s+selector:\n\s+kind:\s+)"?alias"?\n(\s+value:\s+)"?pro"?/u, '$1"model-id"\n$2"gemini-3.1-pro-high"');
    assert.notEqual(driftedYaml, originalYaml, "fixture must actually introduce cross-version V3 drift");
    writeFileSync(sourcePath, driftedYaml, "utf8");
    assert.equal(validatePipelineUserV3(parseYaml(driftedYaml), { source: "pipeline.user.yaml" }).ok, false);

    // 5. Preflight in declined+uninstalled state surfaces read-only plan-reinstall nextAction.
    const pre = observePipelineStartPreflight({
      cwd: root,
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      checkCloneProvisioningFn: readyCloneProvisioning,
    });
    assert.equal(pre.status, "pipeline-governance-declined");
    assert.equal(pre.nextAction?.mutation, false);
    assert.equal(pre.nextAction?.argv?.[1], "plan-reinstall");
    assert.equal(pre.nextAction?.argv?.[3], root);

    // 6. Inspect routes to plan-reinstall instead of runner-profile-migration-v3 deadlock.
    const inspected = inspectProjectOnboardingV3({ rootDir: root, runner: "codex", intent: "bootstrap" });
    assert.equal(inspected.nextAction?.argv?.[1], "plan-reinstall", JSON.stringify(inspected));
    assert.equal(inspected.nextAction?.mutation, false);

    // 7. plan-reinstall upgrades pipeline.user.yaml, reseeds journal targets, creates absent critic-high-risk.toml, and plans state restore.
    const reinstallPlan = planProjectOnboardingReinstall({ rootDir: root });
    assert.equal(reinstallPlan.status, "ready", JSON.stringify(reinstallPlan));
    assert.equal(reinstallPlan.case, "after-uninstall");
    const plannedPaths = reinstallPlan.targets.map((target) => target.path);
    assert.ok(plannedPaths.includes("pipeline.user.yaml"), JSON.stringify(plannedPaths));
    assert.ok(plannedPaths.includes(".claude/pipeline.yaml"), JSON.stringify(plannedPaths));
    assert.ok(plannedPaths.includes(".codex/agents/critic-high-risk.toml"), JSON.stringify(plannedPaths));
    assert.equal(reinstallPlan.targets.find((target) => target.path === ".codex/agents/critic-high-risk.toml").before.status, "absent");
    assert.deepEqual(reinstallPlan.retainedState.map((entry) => [entry.path, entry.disposition]), [["project/pipeline-state.json", "restore"]]);

    // 8. apply-reinstall applies cleanly, validates upgraded pipeline.user.yaml, creates critic-high-risk.toml, restores state, and re-enrolls governance.
    const applied = applyProjectOnboardingReinstall({ rootDir: root, planSha256: reinstallPlan.planSha256, activate: true, runner: "codex" });
    assert.equal(applied.status, "applied", JSON.stringify(applied));
    assert.equal(validatePipelineUserV3(parseYaml(readFileSync(sourcePath, "utf8")), { source: "pipeline.user.yaml" }).ok, true);
    assert.equal(existsSync(highRiskToml), true);
    assert.equal(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"), stateBefore);
    assert.equal(observeGovernanceScope({ rootDir: root }).state, "active");
  } finally {
    for (const run of cleanups) run();
  }
});

// C68 D4 item 2 (X4, AC-142): the Critic route is tried once at the start of a run (model-free sandbox preflight, intermediate level) and reported as a
// status line with the typed cause. A warning: it never decides the exit code, and a route that failed or was not tried is never reported as isolated.
function fakeStartProbe(t, { receipt = null, error = null, status = 0, stderr = "" } = {}) {
  const calls = [];
  const spawn = (command, argv) => {
    calls.push({ command, argv });
    const receiptPath = argv[argv.indexOf("--receipt") + 1];
    if (receipt !== null) writeFileSync(receiptPath, JSON.stringify({ schema: "pipeline.codex-sandbox-preflight.v1", ...receipt }));
    return { status, stdout: "", stderr, ...(error === null ? {} : { error }) };
  };
  return { calls, spawn };
}

test("X4-P1: a Codex run runs the model-free intermediate sandbox preflight once and reports the sandboxed route", (t) => {
  const probe = fakeStartProbe(t, { receipt: { eligibility: "intermediate", terminalCode: "ok" } });
  const status = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: probe.spawn, codexPath: "/opt/fixture/codex", platform: "linux" });
  assert.equal(status.status, "sandboxed");
  assert.equal(probe.calls.length, 1, "tried exactly once");
  const { argv } = probe.calls[0];
  assert.deepEqual(argv.slice(1, 6), ["--run", "--kind", "intermediate", "--codex", "/opt/fixture/codex"]);
  assert.equal(argv[6], "--receipt");
  assert.equal(resolve(argv[7]), argv[7], "the receipt path is absolute");
  assert.equal(existsSync(dirname(argv[7])), false, "the temporary receipt directory is removed");
});

test("X4-P2: a failed sandbox preflight is a fallback warning with the receipt's typed cause; no receipt is untested with the typed start cause", () => {
  const failing = fakeStartProbe(null, { receipt: { eligibility: "none", terminalCode: "child-stdio-error" }, status: 1 });
  const fallback = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: failing.spawn, codexPath: "/opt/fixture/codex", platform: "linux" });
  assert.equal(fallback.status, "fallback");
  assert.equal(fallback.detail, "child-stdio-error");
  const timeout = fakeStartProbe(null, { error: { code: "ETIMEDOUT" }, status: null });
  const timedOut = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: timeout.spawn, codexPath: "/opt/fixture/codex", platform: "linux" });
  assert.deepEqual([timedOut.status, timedOut.detail], ["untested", "start-probe-timeout"]);
  const refused = fakeStartProbe(null, { status: 2, stderr: '{"schema":"pipeline.codex-sandbox-preflight.v1","terminalCode":"profile-error"}\n' });
  const profileError = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: refused.spawn, codexPath: "/opt/fixture/codex", platform: "linux" });
  assert.deepEqual([profileError.status, profileError.detail], ["untested", "profile-error"]);
  const crashed = fakeStartProbe(null, { status: 1, stderr: "boom" });
  assert.deepEqual(preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: crashed.spawn, codexPath: "/opt/fixture/codex", platform: "linux" }).detail, "start-probe-failed");
});

test("X4-P3: no Codex binary, a non-Linux host, a native runner or a throwing spawn start no probe and are never reported as sandboxed", () => {
  const never = fakeStartProbe(null, { receipt: { eligibility: "intermediate", terminalCode: "ok" } });
  const noBinary = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: never.spawn, codexPath: null, platform: "linux" });
  assert.deepEqual([noBinary.status, noBinary.detail], ["untested", "codex-binary-not-found"]);
  const windows = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: never.spawn, codexPath: "/opt/fixture/codex", platform: "win32" });
  assert.deepEqual([windows.status, windows.detail], ["untested", "platform-not-linux"]);
  for (const runner of ["claude", "antigravity"]) assert.equal(preflightModule.observeCriticRouteAtStart({ runner, spawn: never.spawn, codexPath: "/opt/fixture/codex", platform: "linux" }).status, "native");
  assert.equal(never.calls.length, 0, "none of these starts the preflight");
  const throwing = preflightModule.observeCriticRouteAtStart({ runner: "codex", spawn: () => { throw new Error("EPERM"); }, codexPath: "/opt/fixture/codex", platform: "linux" });
  assert.equal(throwing.status, "untested");
});

const X4_REAL_SKIP = process.platform !== "linux" ? "typed-skip: the Codex sandbox preflight is Linux-only"
  : spawnSync("codex", ["--version"], { encoding: "utf8" }).status === 0 ? false : "typed-skip: no Codex CLI is installed on PATH";
test("X4-P5: with a real Codex CLI the start attempt reaches the sandboxed route on this host [real CLI]", { skip: X4_REAL_SKIP, timeout: 120_000 }, () => {
  const status = preflightModule.observeCriticRouteAtStart({ runner: "codex" });
  process.stderr.write(`# real start status: ${JSON.stringify(status)}\n`);
  assert.equal(status.status, "sandboxed", status.line);
});

test("X4-P4: only a fallback or untested route prints a notice; the printed preflight line carries the status and the entry observes it only in a governed Elephant or role-less run", () => {
  assert.equal(preflightModule.criticRouteNotice({ status: "sandboxed", line: "x" }), "");
  assert.equal(preflightModule.criticRouteNotice({ status: "native", line: "x" }), "");
  assert.equal(preflightModule.criticRouteNotice({ status: "fallback", line: "Critic route (codex): NOT isolated" }), "Critic route (codex): NOT isolated");
  assert.equal(preflightModule.criticRouteNotice({ status: "untested", line: "Critic route (codex): untested" }), "Critic route (codex): untested");
  assert.equal(preflightModule.criticRouteNotice(undefined), "");
  // C75 L2 R-16: the browser capability is one visible line before design decisions, ready or not; nothing is printed when it was not observed.
  assert.equal(preflightModule.browserCapabilityNotice(undefined), "");
  assert.equal(preflightModule.browserCapabilityNotice({ state: "ready", code: "ready" }), "Browser capability: ready.");
  const notReady = preflightModule.browserCapabilityNotice({ state: "unavailable", code: "BEV-NO-RUNNER", notice: "Browser evidence is unavailable here." });
  assert.match(notReady, /^Browser capability: unavailable \(BEV-NO-RUNNER\)\. Browser evidence is unavailable here\./u);
  assert.match(notReady, /open item/u, "a browser product's device/browser check is then a named open item");
  const source = readFileSync(new URL("./pipeline-start-preflight.mjs", import.meta.url), "utf8");
  assert.match(source, /options\?\.criticRoute === undefined \? \{\} : \{ criticRoute: options\.criticRoute \}/u, "main carries the status beside the typed result");
  assert.match(source, /observeCriticRouteAtStart\(/u, "the process entry observes it");
  assert.doesNotMatch(source.slice(source.indexOf("export function pipelineStartPreflightExitCode"), source.indexOf("export const WORKTREE_SWEEP_SCHEMA")), /criticRoute/u, "the exit code never reads it");
});

// C70 T (X2, G9): the browser capability is read once per host at bootstrap, so the evidence route is chosen at design time.
function browserCapabilityFixture(t, { state = "host-dependency-missing" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "bcap-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const rootDir = join(base, "project");
  const common = join(base, "common");
  mkdirSync(join(rootDir, "node_modules", "playwright"), { recursive: true });
  mkdirSync(common, { recursive: true });
  writeFileSync(join(rootDir, "node_modules", "playwright", "package.json"), JSON.stringify({ name: "playwright", version: "1.50.1" }));
  const calls = [];
  const probe = () => {
    calls.push(1);
    return state === "ready" ? { status: "ready", code: "BEP-BROWSER-E2E-READY" }
      : { status: "unavailable", code: "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE" };
  };
  const active = () => ({ state: "active" });
  const options = { rootDir, runner: "claude", probe, observeGovernanceScopeFn: active, dependencies: { gitCommonDirFn: () => common } };
  return { calls, options, active };
}

test("C70-T-1: the bootstrap line carries browserCapability from an injected host-dependency-missing probe, and a second run with the same hostKey does not call the probe again", (t) => {
  assert.equal(typeof preflightModule.observeBrowserCapabilityForEntry, "function", "the entry exports the readback seam");
  const { calls, options } = browserCapabilityFixture(t);
  const first = preflightModule.observeBrowserCapabilityForEntry(undefined, options);
  assert.equal(first.state, "host-dependency-missing");
  assert.equal(first.code, "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE");
  assert.equal(first.cached, false);
  assert.match(first.notice, /now, not at Verify/u);
  const second = preflightModule.observeBrowserCapabilityForEntry("elephant", options);
  assert.equal(calls.length, 1, "the same hostKey reads the cache");
  assert.deepEqual([second.state, second.cached, second.hostKey], ["host-dependency-missing", true, first.hostKey]);
  assert.ok(Buffer.byteLength(JSON.stringify(second)) < 700, "one short object on the bootstrap line");
});

test("C70-T-2: only a governed Elephant or role-less bootstrap reads the browser capability; a Goldfish, a Critic and an ungoverned directory read nothing and launch nothing", (t) => {
  assert.equal(typeof preflightModule.observeBrowserCapabilityForEntry, "function");
  const { calls, options } = browserCapabilityFixture(t, { state: "ready" });
  for (const role of ["goldfish", "critic"]) assert.equal(preflightModule.observeBrowserCapabilityForEntry(role, options), undefined, role);
  assert.equal(preflightModule.observeBrowserCapabilityForEntry(undefined, { ...options, observeGovernanceScopeFn: () => ({ state: "inactive" }) }), undefined);
  assert.equal(preflightModule.observeBrowserCapabilityForEntry(undefined, { ...options, observeGovernanceScopeFn: () => { throw new Error("boom"); } }), undefined);
  assert.equal(calls.length, 0);
  const ready = preflightModule.observeBrowserCapabilityForEntry(undefined, options);
  assert.deepEqual([ready.state, Object.hasOwn(ready, "notice")], ["ready", false]);
});

// C75 AF V4 (AC-264 is the closest existing accepted criterion): the bootstrap answer carries the compact grammar card once, beside the typed result, for a session that may run the full grammar.
test("C75 AF V4 a ready or soft-refresh bootstrap answer carries the grammar card; every other status carries none; main spreads it beside the result", async () => {
  assert.equal(typeof preflightModule.grammarCardField, "function", "the field producer is exported");
  const core = await import("../lib/grammar-denials-core.mjs");
  for (const status of ["ready", "plugin-refresh-required"]) assert.deepEqual(preflightModule.grammarCardField(status), { grammarCard: core.GRAMMAR_CARD }, status);
  for (const status of ["plugin-identity-unavailable", "hook-refresh-required", "pipeline-governance-inactive", undefined]) assert.deepEqual(preflightModule.grammarCardField(status), {}, String(status));
  assert.ok(core.GRAMMAR_CARD.length <= 12);
  const source = readFileSync(new URL("./pipeline-start-preflight.mjs", import.meta.url), "utf8");
  assert.match(source, /\.\.\.grammarCardField\(result\.status\)/u, "main puts the card into the printed envelope");
});

test("C70-T-3: main carries browserCapability beside the typed result, the entry observes it, and the exit code never reads it", () => {
  const source = readFileSync(new URL("./pipeline-start-preflight.mjs", import.meta.url), "utf8");
  assert.match(source, /options\?\.browserCapability === undefined \? \{\} : \{ browserCapability: options\.browserCapability \}/u);
  assert.match(source, /observeBrowserCapabilityForEntry\(role\)/u, "the process entry observes it");
  assert.doesNotMatch(source.slice(source.indexOf("export function pipelineStartPreflightExitCode"), source.indexOf("export const WORKTREE_SWEEP_SCHEMA")), /browserCapability/u, "the exit code never reads it");
});

// ---- C72 W1-I: runtime refusals name their cause (B3, C8, C13). Namespace imports: a missing export fails ONE case, never the file. ----
import * as preflightCoreW1i from "../lib/pipeline-start-preflight-core.mjs";
import * as sandboxFailureW1i from "../lib/sandbox-failure.mjs";
import { selectModelRoleForTask as selectModelRoleForTaskW1i } from "./model-role-dispatch-select.mjs";

test("C72-W1I B3: a dispatched child whose identity is unbound is never ready, names the coordinator's next step, and exits non-zero", () => {
  const refusal = () => ({ ok: false, status: "refused", code: "MODEL-ROLE-SESSION-IDENTITY-CONFLICT" });
  for (const role of ["goldfish", "critic"]) {
    const out = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role } }, refusal, {});
    assert.equal(out.status, "child-identity-unbound", role);
    assert.equal(out.modelRoleBootstrap.code, "MODEL-ROLE-SESSION-IDENTITY-CONFLICT", role);
    assert.match(out.childIdentity.nextAction, /coordinator/iu, "names who acts next");
    assert.match(out.childIdentity.nextAction, /(?:stop|do not)/iu, "and that the child does not proceed");
    assert.equal(pipelineStartPreflightExitCode(out), 2, `${role}: a non-ready status exits non-zero`);
  }
  // Only a child and only this code: the coordinator and every other refusal keep the envelope's own status.
  assert.equal(preflightCoreW1i.attachModelRoleBootstrap({ status: "ready" }, refusal, {}).status, "ready");
  assert.equal(preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "elephant" } }, refusal, {}).status, "ready");
  const other = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "goldfish" } }, () => ({ ok: false, status: "refused", code: "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED" }), {});
  assert.equal(other.status, "ready");
});

test("C72-W1I B3: the unbound-child refusal also holds when the bootstrap answers asynchronously", async () => {
  const out = await preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "goldfish" } }, async () => ({ ok: false, status: "refused", code: "MODEL-ROLE-SESSION-IDENTITY-CONFLICT" }), {});
  assert.equal(out.status, "child-identity-unbound");
});

// C72B-X1-A: a Codex native child carries the coordinator's ROOT session id and its OWN thread id.
const childEnvX1 = { CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "child-thread-2" };
const conflictX1 = () => ({ ok: false, status: "refused", code: "MODEL-ROLE-SESSION-IDENTITY-CONFLICT" });

test("C72B-X1-A: the bootstrap seam hands the envelope's role to the bootstrap, and a child whose own thread binds is not stopped", () => {
  let seen = null;
  preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "goldfish" } }, (args) => { seen = args; return conflictX1(); },
    { rootDir: "/repo", runner: "codex", env: childEnvX1, readOnly: true });
  assert.equal(seen.role, "goldfish", "the role reaches the bootstrap");
  assert.equal(seen.readOnly, true, "the other arguments are unchanged");
  for (const role of ["goldfish", "critic"]) {
    const out = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role } }, conflictX1,
      { rootDir: "/repo", runner: "codex", env: childEnvX1, readOnly: true });
    assert.equal(out.status, "ready", `${role}: a child whose thread binds is not child-identity-unbound`);
    assert.equal(out.childIdentity.code, "MODEL-ROLE-SESSION-IDENTITY-CHILD-OBSERVED", role);
    assert.equal(out.childIdentity.parentRecorded, true, role);
    assert.match(out.childIdentity.notice, /readback above was taken without the child role/u, role);
    assert.equal(JSON.stringify(out).includes("child-thread-2") || JSON.stringify(out).includes("root-session-1"), false, `${role}: no raw id is printed`);
    assert.equal(pipelineStartPreflightExitCode(out), 0, role);
  }
  const elephant = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "elephant" } }, conflictX1,
    { rootDir: "/repo", runner: "codex", env: childEnvX1, readOnly: true });
  assert.equal(elephant.status, "ready", "the coordinator's envelope keeps its own status");
  assert.equal(elephant.childIdentity, undefined, "and gets no child binding");
});

test("C72B-X1-A: a child that still cannot bind stops, names which ids exist without printing them, and says a coordinator rebootstrap cannot repair it", () => {
  for (const env of [{ CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "../child-thread" }, { CODEX_SESSION_ID: "bad id/root-session-1", CODEX_THREAD_ID: "child-thread-2" }, {}]) {
    const out = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role: "goldfish" } }, conflictX1,
      { rootDir: "/repo", runner: "codex", env, readOnly: true });
    assert.equal(out.status, "child-identity-unbound", JSON.stringify(env));
    const text = out.childIdentity.nextAction;
    assert.match(text, env.CODEX_SESSION_ID === undefined ? /CODEX_SESSION_ID absent/u : /CODEX_SESSION_ID present/u);
    assert.match(text, env.CODEX_THREAD_ID === undefined ? /CODEX_THREAD_ID absent/u : /CODEX_THREAD_ID present/u);
    assert.equal(/root-session-1|child-thread/u.test(JSON.stringify(out)), false, "no raw id is printed");
    assert.match(text, /(?:stop|do not)/iu);
    assert.match(text, /coordinator re-bootstrap cannot change a child's environment/iu);
    assert.doesNotMatch(text, /re-run the bootstrap in the coordinator session/u, "the advice that cannot work is gone");
    assert.match(text, /node <plugin-root>\/scripts\/slice-queue\.mjs cancel <slice> --started --reason "<why>" --class wrong-premise/u);
    assert.match(text, /<slice>-r2/u);
  }
});

test("C72-W1I C13: a policy-required bootstrap status is an expected informational status, not a failure", () => {
  const field = preflightCoreW1i.modelRoleBootstrapField({ status: "refused", code: "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED" });
  assert.equal(field.informational, true);
  assert.match(field.notice, /expected/iu);
  assert.match(field.notice, /pipeline\.user\.yaml/u, "names where the route is configured");
  assert.equal(Object.hasOwn(preflightCoreW1i.modelRoleBootstrapField({ status: "ready", code: "X" }), "informational"), false);
});

// C73 S5b (AC-264; Codex greenfield 2026-11-30: workers read the refusal-style code inside a READY envelope as a stop): a pending human confirmation is reported as
// `pending-confirmation` with who confirms and the one command; the machine code stays, last. A human's rejection keeps its old closed shape.
test("C73 S5b: a pending human confirmation reads as pending-confirmation, informational, with who confirms and the command, the machine code last", () => {
  const code = "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED";
  const field = preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "confirmation-required", code });
  assert.equal(field.status, "pending-confirmation");
  assert.equal(field.informational, true);
  assert.equal(field.confirmedBy, "human");
  assert.match(field.notice, /blocks nothing/u);
  assert.match(field.notice, /an agent cannot answer/u);
  assert.match(field.command, /^node <plugin-root>\/scripts\/model-role-bootstrap\.mjs --repo-root <project-root> --runner <codex\|claude>$/u);
  assert.equal(field.code, code, "the machine code stays in its own subfield");
  assert.equal(Object.keys(field).at(-1), "code", "and is not the first thing a reader meets");
  assert.equal(JSON.stringify(field).indexOf(code), JSON.stringify(field).lastIndexOf(code), "the code appears once");
  assert.deepEqual(preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "confirmation-required", code: "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED" }),
    { status: "confirmation-required", code: "MODEL-ROLE-BOOTSTRAP-NOT-CONFIRMED" });
  assert.equal(preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "admission-pending", code: "MODEL-ROLE-BOOTSTRAP-ADMISSION-PENDING" }).status, "admission-pending");
  const noCommit = preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "unavailable", code: "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET", notice: "run this again after the first commit" });
  assert.deepEqual(noCommit, { status: "unavailable", code: "MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET", informational: true, notice: "run this again after the first commit" });
  assert.deepEqual(preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "unavailable", code: "MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE" }), { status: "unavailable", code: "MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE" });
});

test("C72-W1I C13: MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE names the route that is available", () => {
  const selected = selectModelRoleForTaskW1i({ rootDir: "/repo", runner: "codex", taskRoute: "duty.unknown", env: { CODEX_SESSION_ID: "session-w1i" },
    routeSource: { ok: false, code: "MODEL-ROLE-ROUTE-SOURCE-INCOMPLETE" },
    familyInvocationEntry: { observeActivation: () => ({ ok: true, status: "inactive" }) }, readCommonDir: () => "/repo/.git" });
  assert.equal(selected.code, "MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE");
  assert.match(selected.nextAction, /duty\.unknown/u, "names the refused route");
  assert.match(selected.nextAction, /duty\.implement/u, "and one that is available");
});

test("C72-W1I C8: an EPERM from a sandboxed spawn is named as the sandbox boundary with the host-authorized retry, not a home-directory problem", () => {
  assert.equal(typeof sandboxFailureW1i.describeSandboxFailure, "function");
  const failure = sandboxFailureW1i.sanitizeSandboxFailure({ failureCode: "sandbox_spawn_failed", osCode: "EPERM", syscall: "spawnSync", executionBoundary: "nested-codex-sandbox", originLayer: "native-standard" });
  const text = sandboxFailureW1i.describeSandboxFailure(failure);
  assert.match(text, /sandbox boundary/iu);
  assert.match(text, /host-authorized/iu, "names the retry");
  assert.doesNotMatch(text, /home.?dir/iu, "never reads as a home-directory problem");
  assert.equal(sandboxFailureW1i.describeSandboxFailure(sandboxFailureW1i.sanitizeSandboxFailure({ failureCode: "sandbox_spawn_failed", osCode: "ENOENT" })), null, "only a permission refusal is the sandbox's");
});

// C72b O1 (B2): when the loaded Antigravity runner view is older than the installed plugin, the first start prints the one refresh instead of failing later with a drift code.
test("C72b O1 B2: agyRefreshNotice is one plain line naming the exact refresh command, and only for a hint that carries one", () => {
  const notice = preflightModule.agyRefreshNotice;
  assert.equal(typeof notice, "function", "the entry exports the notice");
  const line = notice({ governed: true, loaded: { status: "refresh-required" }, refresh: { kind: "command", executable: "/fixture/node", argv: ["/fixture/src/install-agy.mjs", "--refresh", "--yes"], mutation: true, requiresConfirmation: true } });
  assert.doesNotMatch(line, /\n/u, "one line");
  assert.match(line, /install-agy\.mjs"? --refresh --yes/u);
  assert.match(line, /differs from the installed plugin/u);
  assert.match(line, /restart/iu, "the refresh is followed by an Agy restart");
  for (const hint of [null, undefined, {}, { governed: true, loaded: { status: "refresh-required" } }, { refresh: { argv: [] } }, { refresh: { executable: "/x", argv: ["a", 5] } }]) assert.equal(notice(hint), "", JSON.stringify(hint));
});

test("C72b O1 B2: the process entry prints that notice to stderr beside the other plain notices, and it never decides the exit code", () => {
  const code = readFileSync(fileURLToPath(new URL("./pipeline-start-preflight.mjs", import.meta.url)), "utf8");
  assert.match(code, /agyRefreshNotice\(agyStartHint\)/u);
  assert.match(code, /process\.stderr\.write\(`\$\{agyNotice\}\\n`\)/u);
});

// C73 G1 (AC-264 closest accepted criterion; CX20, CX23, item 9): the second identical child-identity stop ends cleanly, the informational model-role fields lead with the notice, and a child's unresolved continuity
// source stays one compact line.
test("C73 G1 CX20: the child-identity stop names what the SECOND identical stop of the same slice means: a new coordinator session does not help, no Goldfish exemption, the defect report to the PO, then stop cleanly", () => {
  for (const role of ["goldfish", "critic"]) {
    const out = preflightCoreW1i.attachModelRoleBootstrap({ status: "ready", roleScope: { role } }, conflictX1, { rootDir: "/repo", runner: "codex", env: {}, readOnly: true });
    const text = out.childIdentity.nextAction;
    assert.match(text, /second identical (?:identity )?stop/iu, role);
    assert.match(text, /a new coordinator session does not help/iu, role);
    assert.match(text, /no Goldfish exemption/iu, role);
    assert.match(text, /defect report/iu, role);
    assert.match(text, /<slice>-r2/u, `${role}: the first repair stays named`);
    assert.doesNotMatch(text, /ask (?:the PO )?for (?:a|an) (?:Goldfish )?exemption/iu, role);
  }
});
test("C73 G1 CX23: the informational model-role fields lead with 'Notice, no action needed' (the notice is the first key of the printed field), and no code is renamed", () => {
  const confirm = preflightCoreW1i.modelRoleBootstrapField({ ok: false, status: "confirmation-required", code: "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED" });
  const policy = preflightCoreW1i.modelRoleBootstrapField({ status: "refused", code: "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED" });
  for (const field of [confirm, policy]) {
    assert.equal(Object.keys(field)[0], "notice", JSON.stringify(field));
    assert.match(field.notice, /^Notice, no action needed/u);
    assert.ok(JSON.stringify(field).startsWith('{"notice":"Notice, no action needed'), "the printed line leads with it");
  }
  assert.equal(confirm.code, "MODEL-ROLE-BOOTSTRAP-HUMAN-CONFIRMATION-REQUIRED", "the machine code is kept: consumers key on it");
  assert.equal(policy.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  assert.match(confirm.notice, /an agent cannot answer/u, "the S5b sentences stay");
  assert.match(policy.notice, /pipeline\.user\.yaml/u);
});
test("C73 G1 item 9: a child role's unresolved continuity source stays one compact status line", () => {
  const orientation = { status: "blocked", architectureProjection: { findings: Array.from({ length: 40 }, (_, i) => ({ code: "ARCH-CONTINUITY-SOURCE-UNRESOLVED", i })) } };
  for (const role of ["goldfish", "critic"]) {
    const scoped = preflightCoreW1i.scopePreflightToRole({ status: "ready", architectureOrientation: orientation, executionBoundary: "default" }, { role });
    assert.deepEqual(scoped.architectureOrientation, { status: "blocked", withheldForRole: role });
    assert.ok(JSON.stringify(scoped).length < 700, `${role}: compact`);
  }
});

test("AGY18-P0-3: --role critic skips Elephant-only probes and scratch/worktree housekeeping while keeping bootstrapFacts and roleScope", () => {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const { line } = runPreflightProcess({}, ["--role", "critic"], { cwd: repoRoot });
  assert.equal(line.schema, "pipeline.start-preflight.v1");
  assert.equal(line.roleScope?.role, "critic");
  assert.equal(line.bootstrapFacts?.schema, "pipeline.bootstrap-facts.v1");
  for (const omitted of [
    "bootstrapHousekeeping",
    "environmentReadiness",
    "agyStartHint",
    "nodeSandbox",
    "hostSkillCatalog",
    "observationGovernance",
  ]) {
    assert.equal(Object.hasOwn(line, omitted), false, `critic preflight must omit ${omitted}`);
  }
});

test("C108: --role goldfish skips Elephant-only probes and housekeeping while keeping roleScope, bootstrapFacts, and nodeSandbox", () => {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const { line } = runPreflightProcess({}, ["--role", "goldfish"], { cwd: repoRoot });
  assert.equal(line.schema, "pipeline.start-preflight.v1");
  assert.equal(line.roleScope?.role, "goldfish");
  assert.equal(line.bootstrapFacts?.schema, "pipeline.bootstrap-facts.v1");
  assert.equal(typeof line.nodeSandbox?.gitSpawnable, "boolean", "goldfish keeps nodeSandbox for Codex sandbox awareness");
  for (const omitted of [
    "bootstrapHousekeeping",
    "environmentReadiness",
    "agyStartHint",
    "hostSkillCatalog",
    "observationGovernance",
    "orphanSessionDescriptors",
    "publicationReadback",
  ]) {
    assert.equal(Object.hasOwn(line, omitted), false, `goldfish preflight must omit ${omitted}`);
  }
});

test("AC-264: observeCoordinatorModelDrift detects drift against pipeline.user.yaml and .claude/pipeline.yaml, honors aliases, and ignores unset env", () => {
  assert.equal(typeof preflightCoreW1i.observeCoordinatorModelDrift, "function");
  const root = mkdtempSync(join(tmpdir(), "preflight-model-drift-"));
  try {
    writeFileSync(
      join(root, "pipeline.user.yaml"),
      "routing:\n  duties:\n    coordinator:\n      claude:\n        selector:\n          value: opus\n"
    );
    const drift = preflightCoreW1i.observeCoordinatorModelDrift({
      rootDir: root,
      runner: "claude",
      env: { CLAUDE_MODEL: "claude-sonnet-5-5" },
    });
    assert.deepEqual(drift, {
      status: "drift",
      runner: "claude",
      declaredModel: "opus",
      observedModel: "claude-sonnet-5-5",
      source: "pipeline.user.yaml",
      message: "Notice: declared coordinator model (opus, from pipeline.user.yaml) differs from observed session model (claude-sonnet-5-5); host runtime does not enforce coordinator model routing automatically.",
    });
    assert.equal(
      preflightCoreW1i.observeCoordinatorModelDrift({
        rootDir: root,
        runner: "claude",
        env: { CLAUDE_MODEL: "claude-opus-4-6" },
      }),
      null,
      "alias family match (opus vs claude-opus-4-6) produces no drift"
    );
    assert.equal(
      preflightCoreW1i.observeCoordinatorModelDrift({
        rootDir: root,
        runner: "claude",
        env: {},
      }),
      null,
      "unset env produces no drift"
    );

    // Fallback to .claude/pipeline.yaml when pipeline.user.yaml lacks coordinator routing.
    writeFileSync(join(root, "pipeline.user.yaml"), "language:\n  human_facing: en\n");
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "modelRouting:\n  coordinator:\n    model: flash\n");
    const agyDrift = preflightCoreW1i.observeCoordinatorModelDrift({
      rootDir: root,
      runner: "antigravity",
      env: { AGY_MODEL: "gemini-2.5-pro" },
    });
    assert.equal(agyDrift?.status, "drift");
    assert.equal(agyDrift?.source, ".claude/pipeline.yaml");
    assert.equal(
      preflightCoreW1i.observeCoordinatorModelDrift({
        rootDir: root,
        runner: "antigravity",
        env: { GEMINI_MODEL: "gemini-4-flash" },
      }),
      null
    );

    // Preflight envelope surfaces coordinatorModelDrift only on drift.
    const withDrift = preflight({
      env: { PIPELINE_SESSION_MODEL: "claude-sonnet-5-5" },
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
    });
    assert.equal(withDrift.coordinatorModelDrift?.status, "drift");
    assert.equal(withDrift.coordinatorModelDrift?.declaredModel, "flash");
    const withoutDrift = preflight({
      env: {},
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
    });
    assert.equal(Object.hasOwn(withoutDrift, "coordinatorModelDrift"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-264 C87-W5: compactReadyEnvelope with opt-in compacts unbound scratch to scratch/preflight-full.json and summarizes unknown readiness probes", () => {
  const root = mkdtempSync(join(tmpdir(), "c87-w5-compact-"));
  try {
    const full = {
      schema: "pipeline.start-preflight.v1",
      status: "ready",
      bootstrapHousekeeping: {
        scratchLifecycle: { schema: "pipeline.bootstrap-scratch-lifecycle.v1", binding: { status: "unbound-no-session-identity" }, faults: [] },
      },
      environmentReadiness: {
        schema: "pipeline.environment-readiness.v1",
        mutation: false,
        nonGating: true,
        ok: false,
        findings: [
          { findingId: "git-version", status: "ok", cause: "ok", repair: null },
          { findingId: "bound-paths-tracked", status: "unknown", cause: "no probe", repair: { kind: "attended-prerequisite", summary: "placeholder" } },
          { findingId: "orphan-descriptors", status: "unknown", cause: "no probe", repair: { kind: "attended-prerequisite", summary: "placeholder" } },
          { findingId: "git-hooks", status: "attended", cause: "foreign hook", repair: { kind: "attended-prerequisite", summary: "fix hook" } },
        ],
      },
    };
    const compact = preflightModule.compactReadyEnvelope(full, { rootDir: root, allowScratchFallback: true, compactUnknownReadiness: true });
    assert.equal(compact.fullEnvelope, "scratch/preflight-full.json");
    assert.deepEqual(JSON.parse(readFileSync(join(root, "scratch/preflight-full.json"), "utf8")), full);
    assert.equal(compact.environmentReadiness.okCount, 1);
    assert.equal(compact.environmentReadiness.unknownCount, 2);
    assert.deepEqual(compact.environmentReadiness.findings.map((f) => f.findingId), ["git-hooks"]);

    // Path traversal string in scratchRelativePath still bails out even with allowScratchFallback.
    const climbing = { ...full, bootstrapHousekeeping: { scratchLifecycle: { binding: { scratchRelativePath: "scratch/../escape" } } } };
    assert.equal(preflightModule.compactReadyEnvelope(climbing, { rootDir: root, allowScratchFallback: true, compactUnknownReadiness: true }), climbing);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-264 C87-W5: observePendingSignatures scans scratch/ read-only for pending requests, computes TTL/HEAD match, and ignores proved or oversized files", () => {
  assert.equal(typeof preflightModule.observePendingSignatures, "function", "observePendingSignatures must be exported");
  const root = mkdtempSync(join(tmpdir(), "c87-w5-pending-sig-"));
  const head = "a".repeat(40);
  const other = "b".repeat(40);
  const nowMs = Date.parse("2026-12-10T10:00:00.000Z");
  try {
    assert.deepEqual(preflightModule.observePendingSignatures(root, { now: () => nowMs, head }), []);
    mkdirSync(join(root, "scratch", "nested"), { recursive: true });
    // Valid critical push request matching HEAD, expires in 45 min.
    writeFileSync(join(root, "scratch", "critical-push-request-fp.json"), JSON.stringify({
      schema: "pipeline.critical-action-approval-request.v1",
      candidate: { commit: head, tree: "c".repeat(40) },
      action: { kind: "push", subjectSha256: "d".repeat(64), expiresAt: "2026-12-10T10:45:00.000Z" },
    }));
    // Expired acceptance push request with stale HEAD.
    writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789abcdef.json"), JSON.stringify({
      schema: "pipeline.feature-acceptance-push-request.v1",
      intentSha256: "e".repeat(64),
      candidate: { commit: other, tree: "f".repeat(40) },
      action: { kind: "acceptance", expiresAt: "2026-12-10T09:30:00.000Z" },
    }));
    // Request that already has a matching proof file -> ignored.
    writeFileSync(join(root, "scratch", "sbom-override-request-1111.json"), JSON.stringify({
      schema: "pipeline.sbom-override-request.v1",
      intentSha256: "1".repeat(64),
      expiresAt: "2026-12-10T12:00:00.000Z",
    }));
    writeFileSync(join(root, "scratch", "sbom-override-proof-1111.json"), JSON.stringify({ schema: "pipeline.po-approval-proof.v1" }));
    // Non-pipeline JSON -> ignored.
    writeFileSync(join(root, "scratch", "other-request-1.json"), JSON.stringify({ schema: "foreign.v1", expiresAt: "2026-12-10T12:00:00.000Z", intentSha256: "2".repeat(64) }));
    // Nested request -> ignored (non-recursive).
    writeFileSync(join(root, "scratch", "nested", "nested-request-1.json"), JSON.stringify({
      schema: "pipeline.critical-action-approval-request.v1",
      candidate: { commit: head, tree: "c".repeat(40) },
      action: { kind: "push", subjectSha256: "d".repeat(64), expiresAt: "2026-12-10T12:00:00.000Z" },
    }));
    // Oversized (>256 KB) -> ignored.
    writeFileSync(join(root, "scratch", "huge-request-1.json"), JSON.stringify({
      schema: "pipeline.critical-action-approval-request.v1",
      candidate: { commit: head, tree: "c".repeat(40) },
      action: { kind: "push", subjectSha256: "d".repeat(64), expiresAt: "2026-12-10T12:00:00.000Z" },
      pad: "x".repeat(270 * 1024),
    }));

    const pending = preflightModule.observePendingSignatures(root, { now: () => nowMs, head });
    assert.equal(pending.length, 2);
    const acc = pending.find((p) => p.path === "scratch/acceptance-push-request-0123456789abcdef.json");
    const push = pending.find((p) => p.path === "scratch/critical-push-request-fp.json");
    assert.ok(push);
    assert.equal(push.kind, "push");
    assert.equal(push.candidate, head);
    assert.equal(push.expired, false);
    assert.equal(push.remainingMinutes, 45);
    assert.equal(push.headMatches, true);
    assert.doesNotMatch(push.statusLine, /\n/u);
    assert.match(push.statusLine, /push/u);
    assert.match(push.statusLine, /45 min/u);

    assert.ok(acc);
    assert.equal(acc.kind, "acceptance");
    assert.equal(acc.expired, true);
    assert.equal(acc.remainingMinutes, 0);
    assert.equal(acc.headMatches, false);
    assert.match(acc.statusLine, /expired/u);
    assert.match(acc.statusLine, /stale HEAD/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-264 C87-W5: main() compacts unbound ready output, strips unknown readiness probes, and attaches pendingSignatures only when pending requests exist", () => {
  const prevCwd = process.cwd();
  const root = mkdtempSync(join(tmpdir(), "c87-w5-main-"));
  try {
    process.chdir(root);
    let outClean = "";
    preflightModule.main({
      write: (text) => { outClean += text; },
      environmentReadiness: {
        schema: "pipeline.environment-readiness.v1",
        mutation: false,
        nonGating: true,
        ok: false,
        findings: [
          { findingId: "git-version", status: "ok", cause: "ok", repair: null },
          { findingId: "bound-paths-tracked", status: "unknown", cause: "no probe", repair: { kind: "attended-prerequisite", summary: "placeholder" } },
          { findingId: "git-hooks", status: "attended", cause: "foreign hook", repair: { kind: "attended-prerequisite", summary: "fix" } },
        ],
      },
    });
    const cleanLine = JSON.parse(outClean.trim());
    if (cleanLine.status === "ready" || cleanLine.status === "plugin-refresh-required") {
      assert.equal(cleanLine.fullEnvelope, "scratch/preflight-full.json");
      assert.equal(cleanLine.environmentReadiness.okCount, 1);
      assert.equal(cleanLine.environmentReadiness.unknownCount, 1);
      assert.deepEqual(cleanLine.environmentReadiness.findings.map((f) => f.findingId), ["git-hooks"]);
    }
    assert.equal(Object.hasOwn(cleanLine, "pendingSignatures"), false);
    assert.equal(Object.hasOwn(cleanLine, "orphanSessionDescriptors"), false);
    assert.equal(Object.hasOwn(cleanLine, "publicationReadback"), false);
    assert.equal(Object.hasOwn(cleanLine, "commitPolicyNotice"), false);
  } finally {
    process.chdir(prevCwd);
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-264 C101-C: additive preflight notices surface unbound orphan descriptors, publicationReadback, and Claude commitPolicyNotice fail-open", () => {
  assert.equal(typeof preflightModule.observeOrphanSessionDescriptors, "function");
  assert.equal(typeof preflightModule.observePublicationReadback, "function");
  assert.equal(typeof preflightModule.observeCommitPolicyNotice, "function");

  const activeScope = () => ({ state: "active" });
  const inactiveScope = () => ({ state: "inactive" });

  // (a) orphanSessionDescriptors: only unbound candidates, capped at 5 sessionIds
  assert.equal(preflightModule.observeOrphanSessionDescriptors({ observeGovernanceScopeFn: inactiveScope }), undefined);
  assert.equal(preflightModule.observeOrphanSessionDescriptors({
    observeGovernanceScopeFn: activeScope,
    planFn: () => ({ status: "ready", candidates: [{ sessionId: "b1", bindingState: "bound-to-descriptor" }] }),
  }), undefined);
  const orphans = preflightModule.observeOrphanSessionDescriptors({
    observeGovernanceScopeFn: activeScope,
    planFn: () => ({
      status: "ready",
      candidates: [
        { sessionId: "bound-1", bindingState: "bound-to-descriptor" },
        ...Array.from({ length: 6 }, (_, i) => ({ sessionId: `orphan-${i + 1}`, bindingState: "unbound" })),
      ],
    }),
  });
  assert.deepEqual(orphans, {
    severity: "informational",
    actionRequired: false,
    count: 6,
    sessionIds: ["orphan-1", "orphan-2", "orphan-3", "orphan-4", "orphan-5"],
    notice: "Harmless unbound zero-authority prior-session descriptor(s) present (no action required); one-shot close auto-archives them, or clear with session-cleanup.mjs plan-archive-orphan.",
  });

  // (b) publicationReadback: reads confirmed/local-ahead/differs from hash-chained records.jsonl
  const root = mkdtempSync(join(tmpdir(), "c101-c-pub-readback-"));
  try {
    mkdirSync(join(root, ".git", "agent-pipeline", "publication-readback"), { recursive: true });
    const rec = {
      schema: "pipeline.publication-readback.v1",
      recordedAt: "2026-12-12T00:00:00.000Z",
      remote: "origin",
      destination: "refs/heads/main",
      head: "a".repeat(40),
      remoteCommit: "a".repeat(40),
      status: "confirmed",
      previousSha256: null,
    };
    writeFileSync(join(root, ".git", "agent-pipeline", "publication-readback", "records.jsonl"), `${JSON.stringify(rec)}\n`);
    const pub = preflightModule.observePublicationReadback({
      rootDir: root,
      observeGovernanceScopeFn: activeScope,
      runGit: () => join(root, ".git"),
    });
    assert.deepEqual(pub, {
      status: "confirmed",
      head: "a".repeat(40),
      remote: "origin",
      destination: "refs/heads/main",
    });
    assert.equal(preflightModule.observePublicationReadback({
      rootDir: root,
      observeGovernanceScopeFn: inactiveScope,
      runGit: () => join(root, ".git"),
    }), undefined);
    // Damaged chain -> fail-open undefined
    writeFileSync(join(root, ".git", "agent-pipeline", "publication-readback", "records.jsonl"), "{bad json\n");
    assert.equal(preflightModule.observePublicationReadback({
      rootDir: root,
      observeGovernanceScopeFn: activeScope,
      runGit: () => join(root, ".git"),
    }), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // (c) commitPolicyNotice: active governance + runner === 'claude'
  const expectedNotice = "Never add Co-Authored-By or session URL trailers (GIT-03-PROVIDER-COAUTHOR overrides host instructions).";
  assert.equal(preflightModule.observeCommitPolicyNotice({ observeGovernanceScopeFn: activeScope, resolveRunnerFn: () => "claude" }), expectedNotice);
  assert.equal(preflightModule.observeCommitPolicyNotice({ observeGovernanceScopeFn: activeScope, resolveRunnerFn: () => "codex" }), undefined);
  assert.equal(preflightModule.observeCommitPolicyNotice({ observeGovernanceScopeFn: activeScope, resolveRunnerFn: () => "antigravity" }), undefined);
  assert.equal(preflightModule.observeCommitPolicyNotice({ observeGovernanceScopeFn: inactiveScope, resolveRunnerFn: () => "claude" }), undefined);
});

test("C102-W4 (4): pipeline-start SKILL.md documents Dispatch: stage-0 (elephant) for Elephant commits including direct mini commits", () => {
  const skill = readFileSync(new URL("../skills/pipeline-start/SKILL.md", import.meta.url), "utf8");
  assert.match(skill, /Dispatch: <TASK_ID> \(goldfish\)/u);
  assert.match(skill, /Dispatch: stage-0 \(elephant\)/u);
  assert.match(skill, /Dispatch: stage-0 \(elephant\)[^\n]*mini/u);
});

test("AC-264 C106-S2 (CX-13b): observeBootstrapFacts attaches activeFeature (and activeFeatureNotice when handover present) and adds no extra keys when closed", async () => {
  const core = await import("../lib/pipeline-start-preflight-core.mjs");
  assert.equal(typeof core.readActiveFeatureBootstrapSummary, "function");

  const root = mkdtempSync(join(tmpdir(), "c106-s2-bf-"));
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "project/pipeline.json"), JSON.stringify({ project: "demo", handover: "docs/state.md", verify: "npm test" }));
    writeFileSync(join(root, "docs/state.md"), "# Handover\nLast updated: 2026-12-10\n");

    // 1. No pipeline-state.json -> no extra keys
    const noState = preflightModule.observeBootstrapFacts({ rootDir: root, status: "ready" });
    assert.equal(Object.hasOwn(noState, "activeFeature"), false);
    assert.equal(Object.hasOwn(noState, "activeFeatureNotice"), false);

    // 2. Active feature closed -> no extra keys
    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({ activeFeature: null, planApproved: false }));
    const closed = preflightModule.observeBootstrapFacts({ rootDir: root, status: "ready" });
    assert.equal(Object.hasOwn(closed, "activeFeature"), false);
    assert.equal(Object.hasOwn(closed, "activeFeatureNotice"), false);

    // 3. Active feature open with handover present -> activeFeature + activeFeatureNotice
    writeFileSync(join(root, "project/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-active", phase: "implementation" },
      planApproved: true,
    }));
    const withHandover = preflightModule.observeBootstrapFacts({ rootDir: root, status: "ready" });
    assert.deepEqual(withHandover.activeFeature, { id: "feat-active", phase: "implementation", planApproved: true });
    assert.match(withHandover.activeFeatureNotice ?? "", /activeFeature/u);
    assert.match(withHandover.activeFeatureNotice ?? "", /docs\/state\.md/u);

    // 4. Active feature open without handover -> activeFeature only, no activeFeatureNotice
    rmSync(join(root, "docs/state.md"));
    const withoutHandover = preflightModule.observeBootstrapFacts({ rootDir: root, status: "ready" });
    assert.deepEqual(withoutHandover.activeFeature, { id: "feat-active", phase: "implementation", planApproved: true });
    assert.equal(Object.hasOwn(withoutHandover, "activeFeatureNotice"), false);

    // 5. Fallback to .claude/pipeline-state.json
    rmSync(join(root, "project/pipeline-state.json"));
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude/pipeline-state.json"), JSON.stringify({
      activeFeature: { id: "feat-legacy", phase: "design" },
      planApproved: false,
    }));
    const legacy = preflightModule.observeBootstrapFacts({ rootDir: root, status: "ready" });
    assert.deepEqual(legacy.activeFeature, { id: "feat-legacy", phase: "design", planApproved: false });
    assert.equal(Object.hasOwn(legacy, "activeFeatureNotice"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C109 (B8b): grammarCardField attaches windowsShellNote on win32 and stays byte-identical on posix", async () => {
  const core = await import("../lib/grammar-denials-core.mjs");
  const posixReady = preflightModule.grammarCardField("ready", { platform: "linux" });
  assert.deepEqual(posixReady, { grammarCard: core.GRAMMAR_CARD });
  const winReady = preflightModule.grammarCardField("ready", { platform: "win32" });
  assert.deepEqual(winReady.grammarCard, core.GRAMMAR_CARD);
  assert.match(winReady.windowsShellNote, /read_file.*git grep/u);
  assert.deepEqual(preflightModule.grammarCardField("plugin-identity-unavailable", { platform: "win32" }), {});
});
