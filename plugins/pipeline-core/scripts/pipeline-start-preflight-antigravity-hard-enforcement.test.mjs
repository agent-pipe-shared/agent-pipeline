#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

// AGY-HARDENFORCE-DETECT-1: bootstrap-time observability for whether the
// Antigravity hard-enforcement PreInvocation hook (antigravity-start-hint.mjs)
// actually fired this session. This closes the observability gap recorded in
// backlog/items/2026-08-23-antigravity-hard-enforcement-layer-has-two-fail-open-paths.md
// ("Candidate future direction") -- it detects the daemon/node-PATH fail-open,
// it never fixes it (no code fix is possible from inside a hook that never runs).
//
// NVA-ARMEDPROOF-1 (2026-08-27) extends this suite rather than replacing it:
// (a) the lock is now bound to the exact installed plugin version, so a lock
// left behind by an uninstalled or since-upgraded build no longer vouches for
// guards that are no longer installed; (b) the Antigravity runner can no
// longer reach `status: "ready"` when the hard-enforcement layer was not
// observed this session (fail-closed).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdtempSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS,
  ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS,
  ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA,
  observeAntigravityHardEnforcement,
  observePipelineStartPreflight,
  pipelineStartPreflightExitCode,
} from "./pipeline-start-preflight.mjs";

// The version this suite's fixtures agree on as "the currently installed
// build" -- matches `manifest` below, which every `read` mock in this file
// returns regardless of the manifest path requested.
const TEST_VERSION = "0.4.5+test";
const manifest = JSON.stringify({ version: TEST_VERSION });
const pluginList = () => () => JSON.stringify({
  installed: [{
    pluginId: "pipeline-core@agent-pipeline",
    name: "pipeline-core",
    marketplaceName: "agent-pipeline",
    version: TEST_VERSION,
    installed: true,
    enabled: true,
    source: { source: "git", path: "/cache/agent-pipeline/plugins/pipeline-core" },
    marketplaceSource: { sourceType: "git", source: "https://github.com/agent-pipe-shared/agent-pipeline.git" },
  }],
  available: [],
});

// Deterministic, hermetic attestation default for the Claude/Codex-runner
// tests below (mirrors `readyObservation`/`preflight` in
// pipeline-start-preflight.test.mjs, this file's own sibling): those tests
// are about the Antigravity-field/status wiring, not about the separate
// self-application origin/content attestation, so that attestation is
// defaulted to "ready" via an injected `observe` rather than depending on
// this checkout's live git state.
//
// NOT used for the Antigravity-runner wiring tests below: `runner: "agy"`
// is what `evaluateSelfApplicationAttestation`'s downstream
// `normalizeRulesetSource` accepts, but `pipeline-start-preflight.mjs`
// resolves this runner's identity string as `"antigravity"` (env
// `ANTIGRAVITY_AGENT`/`AI_AGENT` -- see its own `runner` resolution) --
// an unrelated, out-of-scope mismatch that makes self-application
// attestation unconditionally fail for a real Antigravity session against a
// real self-application git checkout, regardless of `observe`'s return
// value. In scope here, those tests instead route `scriptUrl` at a
// synthetic path with no `.git` two directories up
// (`pluginRootHasSelfApplicationGit` false), which skips the attestation
// attempt entirely rather than depending on that unrelated bug's outcome.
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
      version: TEST_VERSION,
      manifestSha256: "c".repeat(64),
      contentSha256: "d".repeat(64),
    },
  };
}

// A synthetic scriptUrl under `root` (a fresh tmpdir with no `.git` two
// directories above it) so `pluginRootHasSelfApplicationGit` reads false and
// self-application attestation is skipped entirely -- see readyObservation's
// own comment above for why the Antigravity-runner tests need this instead
// of the `observe` mock.
function noSelfApplicationGitScriptUrl(root) {
  return pathToFileURL(join(root, "scripts", "pipeline-start-preflight.mjs")).href;
}

// These preflight unit cases exercise Antigravity signal wiring. Supply the
// complete current clone-provisioning observation as an explicit dependency so
// their synthetic, non-Git roots do not accidentally test mandatory hook setup.
function currentCloneProvisioning(root) {
  const hooksDir = join(root, ".git", "hooks");
  return {
    schema: "pipeline.clone-provisioning-report.v1",
    status: "ready",
    checks: [
      { id: "pre-push-hook", status: "current", path: join(hooksDir, "pre-push"), repairAction: null },
      { id: "pre-commit-hook", status: "current", path: join(hooksDir, "pre-commit"), repairAction: null },
      { id: "commit-msg-hook", status: "current", path: join(hooksDir, "commit-msg"), repairAction: null },
      { id: "po-profile-receipt", status: "present", path: join(root, ".git", "agent-pipeline", "po-gate", "profile-receipt.json"), repairAction: null },
      { id: "private-state-directory", status: "present", path: join(root, ".git", "agent-pipeline"), repairAction: null },
    ],
  };
}

// A hermetic current Antigravity topology for the preflight wiring cases.
// These cases measure how the hard-enforcement observation affects readiness,
// not the independent physical topology reader's registry/file validation.
function readyAntigravityInstallation(root) {
  return {
    checkCloneProvisioningFn: currentCloneProvisioning,
    antigravityPluginRegistries: () => [JSON.stringify({ entries: [{ path: root }] })],
    observeAntigravityLoadedTopologyFn: ({ loadedPluginRoot }) => ({
      schema: "pipeline.antigravity-loaded-topology.v1",
      status: "current",
      sourcePluginRoot: root,
      loadedPluginRoot,
      loadedKind: "direct",
      sourceContentSha256: "d".repeat(64),
      loadedContentSha256: "d".repeat(64),
      managedContentMismatch: false,
      executingGuardAssurance: "not-established-by-topology",
    }),
  };
}

// Helper mirroring pipeline-start-preflight.test.mjs's own fixture shape:
// a temp directory stands in for `rootDir`/`cwd`, holding a real
// `.git/agent-pipeline/run/session-*/requires-bootstrap.lock` tree so the
// end-to-end wiring (not just the unit-level function) is proven. Cleaned up
// unconditionally after every test that creates one (Restore-before-yield).
function withTempRoot(run) {
  const root = mkdtempSync(join(tmpdir(), "agy-hardenforce-detect-1-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const activeGovernanceScope = ({ rootDir }) => ({
  schema: "pipeline.governance-scope.v1",
  state: "active",
  root: rootDir,
  scopeKey: "a".repeat(64),
  repositoryKind: "git",
  provenance: { kind: "isolated-unit-capability", refs: [] },
  diagnostics: [],
  requiresEnforcement: true,
  hintAllowed: false,
});

// `version` defaults to TEST_VERSION (the "currently installed" build in
// every fixture below) so pre-existing tests that only care about freshness
// keep writing a version-matching lock without having to say so themselves.
// Passing `version: null` explicitly (NOT `undefined`, which would only
// re-trigger the default parameter) writes the older-build plain-text body
// (`locked\n`) that predates NVA-ARMEDPROOF-1's version field entirely.
function writeLock(root, sessionId, mtime, version = TEST_VERSION) {
  const dir = join(root, ".git", "agent-pipeline", "run", `session-${sessionId}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "requires-bootstrap.lock");
  const body = version === null ? "locked\n" : `${JSON.stringify({ locked: true, version })}\n`;
  writeFileSync(path, body, "utf8");
  utimesSync(path, mtime / 1000, mtime / 1000);
  return path;
}

test("a freshly written lock naming the current version is observed, with no warning", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "abc", now - 1000);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.schema, ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA);
    assert.equal(result.observed, true);
    assert.equal(result.warning, null);
    assert.equal(result.freshWindowMs, ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS);
  });
});

test("no lock file at all is not observed, with a clear warning naming GEMINI.md", () => {
  withTempRoot((root) => {
    const result = observeAntigravityHardEnforcement({ rootDir: root, now: Date.now(), currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.match(result.warning, /GEMINI\.md/u);
    assert.match(result.warning, /Prerequisites/u);
  });
});

test("no .git directory at all is not observed and never throws", () => {
  withTempRoot((root) => {
    const result = observeAntigravityHardEnforcement({ rootDir: root, now: Date.now(), currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

test("a lock older than the freshness window is not observed, same as absent", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "old-session", now - ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS - 1);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

test("a lock exactly at the freshness window boundary still counts as observed (inclusive)", () => {
  withTempRoot((root) => {
    const requestedNow = Date.now();
    const lockPath = writeLock(root, "boundary", requestedNow - ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS);
    // `utimesSync()` is allowed to round to the filesystem's timestamp
    // precision. Bind the exact-window assertion to the mtime that was
    // actually persisted instead of assuming the requested fractional value
    // survived byte-for-byte; the production comparison remains inclusive.
    const now = statSync(lockPath).mtimeMs + ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS;
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, true);
  });
});

test("the freshest of several session locks decides observed, even when older ones are stale", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "very-old", now - (10 * ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS));
    writeLock(root, "fresh", now - 500);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, true);
    assert.equal(result.warning, null);
  });
});

test("a future mtime is never trusted as evidence of freshness", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "clock-skew", now + 60_000);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
  });
});

test("a directory entry under run/ that is not a session-* name is ignored", () => {
  withTempRoot((root) => {
    const now = Date.now();
    const strayDir = join(root, ".git", "agent-pipeline", "run", "not-a-session");
    mkdirSync(strayDir, { recursive: true });
    writeFileSync(join(strayDir, "requires-bootstrap.lock"), `${JSON.stringify({ locked: true, version: TEST_VERSION })}\n`, "utf8");
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
  });
});

test("scanning a session directory that turns out to hold no lock file at all does not throw", () => {
  withTempRoot((root) => {
    mkdirSync(join(root, ".git", "agent-pipeline", "run", "session-empty"), { recursive: true });
    const result = observeAntigravityHardEnforcement({ rootDir: root, now: Date.now(), currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

test("an injected scan failure folds into not-observed rather than throwing (fail-open)", () => {
  const result = observeAntigravityHardEnforcement({
    rootDir: "/does/not/matter",
    now: Date.now(),
    currentVersion: TEST_VERSION,
    readdir: () => { throw new Error("boom"); },
  });
  assert.equal(result.observed, false);
  assert.notEqual(result.warning, null);
});

// --- Version binding (NVA-ARMEDPROOF-1) -------------------------------------

test("a fresh lock naming a DIFFERENT version is not observed, exactly like an absent lock", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "mismatched", now - 1000, "0.4.4+test");
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

test("a fresh lock with NO version field at all (an older-build body) is not observed", () => {
  withTempRoot((root) => {
    const now = Date.now();
    // version: null writes the pre-binding literal "locked\n" body.
    writeLock(root, "legacy-build", now - 1000, null);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

test("a fresh, version-matching lock alongside an older-build unversioned one still resolves observed via the matching entry", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "legacy-build", now - 500, null);
    writeLock(root, "current-build", now - 200, TEST_VERSION);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, true);
  });
});

test("no currentVersion supplied at all means nothing can ever match, even a fresh version-carrying lock", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "abc", now - 1000, TEST_VERSION);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now });
    assert.equal(result.observed, false);
  });
});

test("an unparseable lock body (corrupted, not JSON) is not observed rather than throwing", () => {
  withTempRoot((root) => {
    const now = Date.now();
    const dir = join(root, ".git", "agent-pipeline", "run", "session-corrupt");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "requires-bootstrap.lock");
    writeFileSync(path, "{not json", "utf8");
    utimesSync(path, (now - 1000) / 1000, (now - 1000) / 1000);
    const result = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION });
    assert.equal(result.observed, false);
    assert.notEqual(result.warning, null);
  });
});

// C68 S1: in a Git worktree `.git` is a pointer FILE, so the private run directory of the repository lives under the
// Git common directory of the primary checkout. A real `git init` + `git worktree add` fixture (no hand-written pointer).
function gitWorktreePair(label) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), `c68-s1-${label}-`)));
  const primary = join(base, "primary");
  const worktree = join(base, "worktree");
  mkdirSync(primary);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(primary, "init", "-q");
  git(primary, "commit", "--allow-empty", "-q", "-m", "base");
  git(primary, "worktree", "add", "-q", "--detach", worktree);
  return { base, primary, worktree };
}

test("C68-S1 (a): a Git worktree finds the run directory that the primary checkout's private state holds", () => {
  const { base, primary, worktree } = gitWorktreePair("agy-hard");
  try {
    assert.equal(lstatSync(join(worktree, ".git")).isFile(), true, "the fixture is a real worktree: .git is a pointer file");
    const now = Date.now();
    writeLock(primary, "wt-session", now - 1000);
    const fromPrimary = observeAntigravityHardEnforcement({ rootDir: primary, now, currentVersion: TEST_VERSION });
    const fromWorktree = observeAntigravityHardEnforcement({ rootDir: worktree, now, currentVersion: TEST_VERSION });
    assert.equal(fromPrimary.observed, true, "the primary checkout still observes its own lock");
    assert.equal(fromWorktree.observed, true, "the worktree observes the same lock through the Git common directory");
    assert.equal(fromWorktree.warning, null);
    const stale = observeAntigravityHardEnforcement({ rootDir: worktree, now: now + ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS + 5000, currentVersion: TEST_VERSION });
    assert.equal(stale.observed, false, "a stale lock is still not observed from the worktree");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// --- Wiring into observePipelineStartPreflight -----------------------------
// Every test below injects `observe: readyObservation` to hold the separate
// self-application origin/content attestation hermetically at "ready" -- so
// any non-"ready" status observed is attributable ONLY to the Antigravity
// hard-enforcement signal under test, never to this checkout's live git state.

test("the Antigravity runner surfaces the observation field end to end, wired through cwd, and status stays ready", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "live", now - 1000);
    const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
      env: { ANTIGRAVITY_AGENT: "1" },
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
      scriptUrl: noSelfApplicationGitScriptUrl(root),
      ...readyAntigravityInstallation(root),
    });
    assert.ok(result.antigravityHardEnforcement);
    assert.equal(result.antigravityHardEnforcement.observed, true);
    assert.equal(result.antigravityHardEnforcement.warning, null);
    assert.equal(result.status, "ready");
    assert.equal(pipelineStartPreflightExitCode(result), 0);
  });
});

test("the Antigravity runner (via AI_AGENT) surfaces a warning when no lock exists, and status is fail-closed, not ready", () => {
  withTempRoot((root) => {
    const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
      env: { AI_AGENT: "antigravity" },
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
      scriptUrl: noSelfApplicationGitScriptUrl(root),
      ...readyAntigravityInstallation(root),
    });
    assert.ok(result.antigravityHardEnforcement);
    assert.equal(result.antigravityHardEnforcement.observed, false);
    assert.match(result.antigravityHardEnforcement.warning, /GEMINI\.md/u);
    assert.equal(result.status, ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS);
    assert.notEqual(result.status, "ready");
    assert.equal(pipelineStartPreflightExitCode(result), 2);
  });
});

test("the Antigravity runner surfaces not-observed for a stale prior-session lock, and status is fail-closed", () => {
  withTempRoot((root) => {
    const now = Date.now();
    writeLock(root, "yesterday", now - ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS - 60_000);
    const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
      env: { ANTIGRAVITY_AGENT: "1" },
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
      scriptUrl: noSelfApplicationGitScriptUrl(root),
      ...readyAntigravityInstallation(root),
    });
    assert.equal(result.antigravityHardEnforcement.observed, false);
    assert.equal(result.status, ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS);
  });
});

test("the Antigravity runner surfaces not-observed for a fresh lock bound to an uninstalled/older version, and status is fail-closed", () => {
  withTempRoot((root) => {
    const now = Date.now();
    // A lock left behind by a build that has since been uninstalled or
    // upgraded: fresh in time, but bound to a version that is no longer the
    // one actually loaded (`manifest` above reports TEST_VERSION).
    writeLock(root, "stale-build", now - 1000, "0.4.4+test");
    const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
      env: { ANTIGRAVITY_AGENT: "1" },
      pluginList: pluginList(),
      read: () => manifest,
      cwd: root,
      scriptUrl: noSelfApplicationGitScriptUrl(root),
      ...readyAntigravityInstallation(root),
    });
    assert.equal(result.antigravityHardEnforcement.observed, false);
    assert.equal(result.status, ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS);
    assert.notEqual(result.status, "ready");
  });
});

test("wiring passes the preflight's own resolved version as currentVersion, not a second independently-derived one", () => {
  withTempRoot((root) => {
    const now = Date.now();
    // The lock names a DIFFERENT version than the one `read` reports as
    // installed -- if the wiring ever passed a hardcoded or mismatched
    // currentVersion, this would spuriously flip to observed regardless of
    // the actual manifest content.
    writeLock(root, "abc", now - 1000, "9.9.9+not-the-installed-version");
    const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
      env: { ANTIGRAVITY_AGENT: "1" },
      pluginList: pluginList(),
      read: () => manifest, // reports TEST_VERSION
      cwd: root,
      observe: readyObservation,
    });
    assert.equal(result.antigravityHardEnforcement.observed, false);
  });
});

// DoD: for Claude/Codex this must not merely "pass" -- the detector must never
// be INVOKED at all. Proven with a spy that throws if called; a passing test
// here is proof of non-invocation, not just of an absent field. Status is
// additionally asserted "ready" (deterministically, via readyObservation):
// NVA-ARMEDPROOF-1's DoD requires "their status must be unaffected", not just
// the field's absence.
test("a Claude session never invokes the Antigravity detector, carries no such field, and status stays ready", () => {
  const spy = () => { throw new Error("must not be invoked for the Claude runner"); };
  const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
    env: { CLAUDECODE: "1" },
    pluginList: pluginList(),
    read: () => JSON.stringify({ version: TEST_VERSION }),
    checkCloneProvisioningFn: currentCloneProvisioning,
    observeAntigravityHardEnforcementFn: spy,
    observe: readyObservation,
  });
  assert.equal(Object.hasOwn(result, "antigravityHardEnforcement"), false);
  assert.equal(result.status, "ready");
});

test("a Codex session never invokes the Antigravity detector, carries no such field, and status stays ready", () => {
  const spy = () => { throw new Error("must not be invoked for the Codex runner"); };
  const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    checkCloneProvisioningFn: currentCloneProvisioning,
    observeAntigravityHardEnforcementFn: spy,
    observe: readyObservation,
  });
  assert.equal(Object.hasOwn(result, "antigravityHardEnforcement"), false);
  assert.equal(result.status, "ready");
});

// Byte-identical surrounding output for Claude/Codex: same exact key set as
// the pre-existing baseline assertion in pipeline-start-preflight.test.mjs
// ("preflight reports exact identity and no-handoff without secret fields"),
// now additionally proven under an injected spy that would blow up the whole
// call if it were ever reached -- so a passing, unchanged key set here is
// proof the new code path contributes nothing observable for these runners.
// The status value itself is also asserted "ready" here (NVA-ARMEDPROOF-1's
// DoD: "their status must be unaffected"), not just the key set -- made
// deterministic via readyObservation rather than depending on live git state.
test("Codex preflight output keys and status are unchanged by this addition (byte-identical surface)", () => {
  const spy = () => { throw new Error("must not be invoked for the Codex runner"); };
  const cwd = "/projects/current";
  const result = observePipelineStartPreflight({ observeGovernanceScopeFn: activeGovernanceScope,
    env: {},
    pluginList: pluginList(),
    read: () => manifest,
    cwd,
    checkCloneProvisioningFn: currentCloneProvisioning,
    observeAntigravityHardEnforcementFn: spy,
    observe: readyObservation,
  });
  assert.deepEqual(Object.keys(result).sort(), [
    "architectureOrientation", "bootstrapPayload", "cloneProvisioning", "concurrentSessionWarning", "effectiveDecisions", "executionBoundary", "handoff", "installedPluginAttestation", "installedSource",
    // Restated 2026-11-02 (candidate 18 Full Verify, QG-04, own hunk; intent kept: the Codex surface is not changed by the Antigravity addition):
    // the preflight gained the runner-capabilities pointer for every runner (pipeline-start-preflight.test.mjs pins it at its own key list), so
    // `runnerCapabilities` is part of the Codex surface too; no other key is added.
    "installedVersion", "mandatoryHookReadiness", "nextAction", "pluginRoot", "rulesetSource", "runnerCapabilities", "schema", "status", "statusScope",
    "version",
  ]);
  assert.equal(result.status, "ready");
  assert.equal(pipelineStartPreflightExitCode(result), 0);
});

test("C107-M5: O(1) sessionId fast-path observes matching lock even when run/ has >256 entries, without scanning directory", () => {
  withTempRoot((root) => {
    const now = Date.now();
    for (let i = 0; i < 270; i += 1) {
      writeLock(root, `stale-${i}`, now - (2 * ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS));
    }
    writeLock(root, "target-session-1", now - 1000);

    // Without sessionId, >256 entries hits AGY-LOCK-SCAN-BOUND and fails open to observed: false.
    const scanned = observeAntigravityHardEnforcement({ rootDir: root, now, currentVersion: TEST_VERSION, env: {} });
    assert.equal(scanned.observed, false);

    // With explicit sessionId, O(1) check succeeds without calling readdir.
    const directExplicit = observeAntigravityHardEnforcement({
      rootDir: root,
      now,
      currentVersion: TEST_VERSION,
      sessionId: "target-session-1",
      readdir: () => { throw new Error("must not scan when direct sessionId lock is fresh"); },
    });
    assert.equal(directExplicit.observed, true);
    assert.equal(directExplicit.warning, null);

    // With env ANTIGRAVITY_SESSION_ID, O(1) check succeeds too.
    const directEnv = observeAntigravityHardEnforcement({
      rootDir: root,
      now,
      currentVersion: TEST_VERSION,
      env: { ANTIGRAVITY_SESSION_ID: "target-session-1" },
      readdir: () => { throw new Error("must not scan when env sessionId lock is fresh"); },
    });
    assert.equal(directEnv.observed, true);
    assert.equal(directEnv.warning, null);

    // Invalid sessionId is rejected safely without path escape.
    const invalidId = observeAntigravityHardEnforcement({
      rootDir: root,
      now,
      currentVersion: TEST_VERSION,
      sessionId: "../outside",
    });
    assert.equal(invalidId.observed, false);
  });
});
