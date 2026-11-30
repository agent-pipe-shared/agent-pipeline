#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * gitleaks.test.mjs -- regression coverage for gitleaks.mjs. Two concerns:
 *   1. CAPABILITY_CONTRACT_V2 (CYB-2D): pure shape/value assertions on the additive, frozen
 *      capability descriptor.
 *   2. The invocation-scope contract (cross-branch scan-scope fix, backlog
 *      2026-07-25-security-scan-cross-branch-gitleaks-findings): that run() ALWAYS passes
 *      `--no-git` to `gitleaks detect` (hermetic in-process spy, no real binary needed), plus an
 *      environment-gated reproduction proving `--no-git` closes the cross-branch git-history leak
 *      against a REAL gitleaks binary + a real `git worktree add --detach` fixture. The broader
 *      run()/isInstalled() status matrix (PASS/FINDINGS/ERROR/SKIPPED classification) stays
 *      covered by security-scan.test.mjs's fixture-binary suite; this file adds only the
 *      scope-guarantee cases that are gitleaks-adapter-local.
 *
 * Run:  node --test plugins/pipeline-core/scripts/security-adapters/gitleaks.test.mjs
 * Exit: 0 = all cases pass, non-zero = at least one case failed.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { name, CAPABILITY_CONTRACT_V2, gitleaksContentAuthorityLine, gitleaksConfigMissingResult, resolveGitleaksConfigPath, run } from "./gitleaks.mjs";
import { resolveTrustedSystemExecutable } from "../tool-identity.mjs";
import { parseArgv, repairStaleIgnoreEntry } from "../gitleaks-repair-ignore.mjs";

test("CAPABILITY_CONTRACT_V2 exists and is frozen", () => {
  assert.ok(CAPABILITY_CONTRACT_V2, "CAPABILITY_CONTRACT_V2 export is missing");
  assert.equal(Object.isFrozen(CAPABILITY_CONTRACT_V2), true);
});

test("CAPABILITY_CONTRACT_V2 fixed top-level fields match the documented v2 contract", () => {
  assert.equal(CAPABILITY_CONTRACT_V2.contractVersion, "v2");
  assert.equal(CAPABILITY_CONTRACT_V2.kind, "capability");
  assert.equal(CAPABILITY_CONTRACT_V2.capabilityId, "cap.secrets");
  assert.equal(CAPABILITY_CONTRACT_V2.controlRef, null);
  assert.equal(CAPABILITY_CONTRACT_V2.supportedEcosystems, null);
  assert.equal(CAPABILITY_CONTRACT_V2.toolVersionConstraint, null);
  assert.equal(CAPABILITY_CONTRACT_V2.networkBehavior, "offline");
  assert.deepEqual(CAPABILITY_CONTRACT_V2.requiredInputs, ["rootDir"]);
  assert.equal(CAPABILITY_CONTRACT_V2.confidenceNormalization, null);
});

test("CAPABILITY_CONTRACT_V2.tool tracks the real `name` export, not a hardcoded duplicate string", () => {
  assert.equal(name, "gitleaks");
  assert.equal(CAPABILITY_CONTRACT_V2.tool, name);
});

test("CAPABILITY_CONTRACT_V2.severityNormalization faithfully transcribes the fixed-high rule", () => {
  assert.equal(CAPABILITY_CONTRACT_V2.severityNormalization.source, "fixed");
  assert.equal(CAPABILITY_CONTRACT_V2.severityNormalization.value, "high");
  assert.equal(typeof CAPABILITY_CONTRACT_V2.severityNormalization.rationale, "string");
  assert.ok(CAPABILITY_CONTRACT_V2.severityNormalization.rationale.length > 0);
});

test("CAPABILITY_CONTRACT_V2.coverageLimitations is a non-empty array of factual strings", () => {
  assert.ok(Array.isArray(CAPABILITY_CONTRACT_V2.coverageLimitations));
  assert.ok(CAPABILITY_CONTRACT_V2.coverageLimitations.length >= 1);
  for (const entry of CAPABILITY_CONTRACT_V2.coverageLimitations) {
    assert.equal(typeof entry, "string");
    assert.ok(entry.length > 0);
  }
});

test("CAPABILITY_CONTRACT_V2.exitCodeMapping transcribes the real exit-code contract", () => {
  assert.match(CAPABILITY_CONTRACT_V2.exitCodeMapping["0"], /status derived from parsed report content/);
  assert.match(CAPABILITY_CONTRACT_V2.exitCodeMapping.nonzero, /scanner_error/);
});

test("CAPABILITY_CONTRACT_V2.timeoutContract matches run()'s real default and mechanism", () => {
  assert.equal(CAPABILITY_CONTRACT_V2.timeoutContract.defaultMs, 300000, "PO 2026-10-21: a full candidate-tree scan needs more than 60 s");
  assert.equal(CAPABILITY_CONTRACT_V2.timeoutContract.cancellable, true);
  assert.match(CAPABILITY_CONTRACT_V2.timeoutContract.mechanism, /spawnSync/);
});

test("CAPABILITY_CONTRACT_V2.evidenceFields matches the real findings.map(...) object shape", () => {
  assert.deepEqual(CAPABILITY_CONTRACT_V2.evidenceFields, ["tool", "severity", "rule", "path", "line", "msg"]);
});

test("CAPABILITY_CONTRACT_V2.coverageLimitations documents the --no-git file-content-only scope", () => {
  // Non-weakening strengthening of the existing non-empty-array check: the descriptor must now
  // honestly transcribe the --no-git scope (not the old, stale "installed binary's own default").
  const joined = CAPABILITY_CONTRACT_V2.coverageLimitations.join("\n");
  assert.match(joined, /--no-git/, "coverageLimitations must mention the --no-git flag");
  assert.doesNotMatch(joined, /unmodified by this adapter/, "the stale pre-fix wording must be gone");
});

// ===============================================================================================
// Invocation-scope contract -- run() ALWAYS passes --no-git (hermetic spy, no real binary)
// ===============================================================================================

test("run() always passes --no-git to `gitleaks detect`, keeping every existing flag (hermetic spy)", async () => {
  const calls = [];
  // Minimal in-process spy: records the argv it is handed and writes an empty (clean) report to
  // the --report-path the adapter chose, so run() parses it and returns PASS. No real binary,
  // no environment dependency -- this assertion holds identically everywhere.
  const spySpawn = (cmd, args) => {
    calls.push({ cmd, args });
    const reportPath = args[args.indexOf("--report-path") + 1];
    writeFileSync(reportPath, "[]");
    return { status: 0, stdout: "", stderr: "", error: null };
  };
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-nogit-spy-"));
  try {
    // config.binaryPath short-circuits PATH resolution -> run() executes the spy directly.
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "PASS", `expected PASS from clean spy report, got ${result.status} (${result.reason ?? ""})`);
    assert.equal(calls.length, 1, "run() must invoke the scanner exactly once");
    const args = calls[0].args;
    assert.equal(args[0], "detect", "first arg must remain the `detect` subcommand");
    assert.ok(args.includes("--no-git"), `--no-git must be present in every detect invocation: ${JSON.stringify(args)}`);
    // Every pre-existing flag remains present and unchanged (the fix adds a flag, removes none).
    for (const flag of ["--source", "--report-format", "json", "--report-path", "--no-banner", "--exit-code", "0"]) {
      assert.ok(args.includes(flag), `existing flag ${flag} must remain in args: ${JSON.stringify(args)}`);
    }
    assert.equal(args[args.indexOf("--source") + 1], rootDir, "--source must still point at rootDir");
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// ===============================================================================================
// Config-path resolution (RW2-GITLEAKSCONFIG) -- GITLEAKS_CONFIG_PATH is self-application-scoped
// (resolved relative to this adapter module's own on-disk location, four directories below the
// repo root); a plugin-only deployment without the repo root present must fail with an explicit,
// specific diagnostic rather than an opaque scanner_error from letting gitleaks itself choke on a
// missing --config path.
// ===============================================================================================

test("gitleaksConfigMissingResult() returns a SKIPPED/success result naming both missing paths (NVA-J-GITLEAKSCONFIG: never a blocking ERROR)", () => {
  const result = gitleaksConfigMissingResult("/nonexistent/marketplace-root/.gitleaks.toml", "/nonexistent/marketplace-root/plugins/pipeline-core/config/security/gitleaks-default.toml");
  assert.equal(result.status, "SKIPPED");
  assert.equal(result.classification, "success", "classification must be 'success' -- security-scan.mjs's scannerEntry() defaults an unclassified SKIPPED to scanner_error otherwise");
  assert.deepEqual(result.findings, []);
  assert.equal(result.raw, null);
  assert.match(result.reason, /\/nonexistent\/marketplace-root\/\.gitleaks\.toml/);
  assert.match(result.reason, /\/nonexistent\/marketplace-root\/plugins\/pipeline-core\/config\/security\/gitleaks-default\.toml/);
});

test("run() short-circuits to gitleaksConfigMissingResult() BEFORE spawning gitleaks when GITLEAKS_CONFIG_PATH is absent (hermetic: fixture binaryPath points at a real, but config-less, sibling dir)", async () => {
  // This repo's own checkout always has a real .gitleaks.toml (GITLEAKS_CONFIG_PATH resolves
  // successfully here), so this case cannot be reproduced by pointing run() at a real missing
  // config -- it is deliberately covered as a pure unit test of the returned shape above, plus a
  // positive regression here confirming GITLEAKS_CONFIG_PATH DOES resolve in this checkout (the
  // self-application case the whole adapter is scoped to), so the new existsSync() guard never
  // fires for the deployment this repo's own verify/security-scan actually runs in.
  const { dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  // This test file lives in the SAME directory as gitleaks.mjs (security-adapters/), so the same
  // four-`..` climb GITLEAKS_CONFIG_PATH itself uses (see gitleaks.mjs) applies unchanged here.
  const configPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", ".gitleaks.toml");
  assert.ok(existsSync(configPath), `expected .gitleaks.toml to exist at the resolved repo-root path in this checkout: ${configPath}`);
  let spawnCalled = false;
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-config-present-spy-"));
  try {
    const spySpawn = (cmd, args) => {
      spawnCalled = true;
      writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "PASS", `expected PASS (config present, clean spy report), got ${result.status} (${result.reason ?? ""})`);
    assert.equal(spawnCalled, true, "gitleaks must still be spawned when the config is present");
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// ===============================================================================================
// NVA-J-GITLEAKSCONFIG -- rootDir must never be a config source; installed-plugin resolution
// must be exercised via a real fixture directory tree, not asserted on an error string.
// ===============================================================================================

test("run() never resolves --config from rootDir, even when a candidate tree plants its own .gitleaks.toml (the config must not be attacker/candidate-controlled)", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-candidate-config-plant-"));
  try {
    // A candidate commit could ship its own .gitleaks.toml trying to weaken the scan (e.g.
    // `useDefault = false`) -- the config must never be sourced from rootDir.
    writeFileSync(join(rootDir, ".gitleaks.toml"), "[extend]\nuseDefault = false\n");
    let invokedConfigArg = null;
    const spySpawn = (cmd, args) => {
      invokedConfigArg = args[args.indexOf("--config") + 1];
      writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "PASS", `expected PASS (real config still resolved), got ${result.status} (${result.reason ?? ""})`);
    assert.ok(invokedConfigArg, "spy must have captured a --config argument");
    assert.notEqual(invokedConfigArg, join(rootDir, ".gitleaks.toml"), "must never point --config at rootDir's own planted file");
    assert.ok(!invokedConfigArg.startsWith(rootDir), `--config must not resolve from anywhere under rootDir, got: ${invokedConfigArg}`);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("resolveGitleaksConfigPath() in THIS checkout resolves to the repo-root config, not the plugin-shipped default (self-application priority)", () => {
  // Same four-`..` climb GITLEAKS_CONFIG_PATH itself uses (gitleaks.mjs), applied from this test
  // file's own location (the same directory as gitleaks.mjs).
  const expectedRepoRootConfig = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", ".gitleaks.toml");
  const resolved = resolveGitleaksConfigPath();
  assert.equal(resolved, expectedRepoRootConfig, "expected the repo-root config to win priority over the plugin-shipped default in this checkout");
  assert.ok(!resolved.includes(join("config", "security", "gitleaks-default.toml")), `must not have fallen back to the plugin-shipped default, got: ${resolved}`);
});

// C22B (QG-04, restated in place, nothing weakened): the adapter now imports lib/generated-artefact-schema.mjs, which every installed plugin ships next to scripts/; the fixtures below
// copy the adapter alone into a synthetic plugin tree, so they carry that one sibling as the real install does. Their assertions are unchanged.
function copyGeneratedArtefactClassifier(fixtureRoot) {
  const libDir = join(fixtureRoot, "plugins", "pipeline-core", "lib");
  mkdirSync(libDir, { recursive: true });
  copyFileSync(fileURLToPath(new URL("../../lib/generated-artefact-schema.mjs", import.meta.url)), join(libDir, "generated-artefact-schema.mjs"));
  // Candidate 33 (L3-pub group 2, QG-04 restated in place, nothing weakened): the adapter imports its code from lib/gitleaks-core.mjs, which every installed plugin ships next to scripts/.
  copyFileSync(fileURLToPath(new URL("../../lib/gitleaks-core.mjs", import.meta.url)), join(libDir, "gitleaks-core.mjs"));
}

test("run() resolves the plugin-shipped default config from an installed-plugin fixture with no repo root anywhere (real resolution algorithm via a copied module, not a mocked path)", async () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "gitleaks-installed-fixture-"));
  const scanRootDir = mkdtempSync(join(tmpdir(), "gitleaks-installed-fixture-scanroot-"));
  try {
    const adapterDir = join(fixtureRoot, "plugins", "pipeline-core", "scripts", "security-adapters");
    const configDir = join(fixtureRoot, "plugins", "pipeline-core", "config", "security");
    mkdirSync(adapterDir, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    // Copy the REAL adapter source verbatim -- this exercises the actual resolution algorithm
    // (climbing from the copy's own on-disk location), not a reimplementation of it.
    const realAdapterPath = fileURLToPath(new URL("./gitleaks.mjs", import.meta.url));
    copyFileSync(realAdapterPath, join(adapterDir, "gitleaks.mjs"));
    copyGeneratedArtefactClassifier(fixtureRoot);
    // Copy the REAL plugin-shipped default config (added by this task) into the same relative
    // position -- proves the shipped file itself, not a synthetic stand-in.
    const realDefaultConfigPath = fileURLToPath(new URL("../../config/security/gitleaks-default.toml", import.meta.url));
    copyFileSync(realDefaultConfigPath, join(configDir, "gitleaks-default.toml"));
    // fixtureRoot has no repo root at all above `plugins/` -- this models an installed-plugin
    // (marketplace) deployment with no Pipeline checkout present anywhere.
    assert.equal(existsSync(join(fixtureRoot, ".gitleaks.toml")), false, "sanity: fixture must carry no repo-root .gitleaks.toml");

    const fixtureModuleUrl = pathToFileURL(join(adapterDir, "gitleaks.mjs")).href;
    const fixtureAdapter = await import(fixtureModuleUrl);
    assert.equal(fixtureAdapter.resolveGitleaksConfigPath(), join(configDir, "gitleaks-default.toml"), "fixture module must resolve to its own plugin-shipped default, not the (absent) repo-root path");

    let invokedConfigArg = null;
    const spySpawn = (cmd, args) => {
      invokedConfigArg = args[args.indexOf("--config") + 1];
      writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await fixtureAdapter.run({ rootDir: scanRootDir, config: { binaryPath: join(scanRootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "PASS", `expected PASS (plugin-shipped default resolved and used), got ${result.status} (${result.reason ?? ""})`);
    assert.equal(invokedConfigArg, join(configDir, "gitleaks-default.toml"), "gitleaks must be invoked with the plugin-shipped default config path");
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
    rmSync(scanRootDir, { recursive: true, force: true });
  }
});

test("C21B a stray .gitleaks.toml four directories above an installed plugin never replaces the shipped ruleset; only a source checkout with harness/ uses the repo-root file", async () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "gitleaks-stray-config-"));
  try {
    const adapterDir = join(fixtureRoot, "plugins", "pipeline-core", "scripts", "security-adapters");
    const configDir = join(fixtureRoot, "plugins", "pipeline-core", "config", "security");
    mkdirSync(adapterDir, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    copyFileSync(fileURLToPath(new URL("./gitleaks.mjs", import.meta.url)), join(adapterDir, "gitleaks.mjs"));
    copyGeneratedArtefactClassifier(fixtureRoot);
    copyFileSync(fileURLToPath(new URL("../../config/security/gitleaks-default.toml", import.meta.url)), join(configDir, "gitleaks-default.toml"));
    writeFileSync(join(fixtureRoot, ".gitleaks.toml"), "[extend]\nuseDefault = true\n");
    const url = pathToFileURL(join(adapterDir, "gitleaks.mjs")).href;
    const installed = await import(`${url}?installed`);
    assert.equal(installed.resolveGitleaksConfigPath(), join(configDir, "gitleaks-default.toml"), "the runner's cache folder must not supply the ruleset");
    mkdirSync(join(fixtureRoot, "harness", "scripts"), { recursive: true });
    writeFileSync(join(fixtureRoot, "harness", "scripts", "verify.mjs"), "\n");
    const checkout = await import(`${url}?checkout`);
    assert.equal(checkout.resolveGitleaksConfigPath(), join(fixtureRoot, ".gitleaks.toml"), "the source checkout keeps its repo-root file");
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("run() degrades to SKIPPED/success (never ERROR) from an installed-plugin fixture where NEITHER the repo-root NOR the plugin-shipped config exists (fail-safe for a stripped/corrupted install)", async () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "gitleaks-installed-fixture-noconfig-"));
  const scanRootDir = mkdtempSync(join(tmpdir(), "gitleaks-installed-fixture-noconfig-scanroot-"));
  try {
    const adapterDir = join(fixtureRoot, "plugins", "pipeline-core", "scripts", "security-adapters");
    mkdirSync(adapterDir, { recursive: true });
    // No `config/security/` directory created at all -- neither candidate config exists anywhere
    // under fixtureRoot.
    const realAdapterPath = fileURLToPath(new URL("./gitleaks.mjs", import.meta.url));
    copyFileSync(realAdapterPath, join(adapterDir, "gitleaks.mjs"));
    copyGeneratedArtefactClassifier(fixtureRoot);

    const fixtureModuleUrl = pathToFileURL(join(adapterDir, "gitleaks.mjs")).href;
    const fixtureAdapter = await import(fixtureModuleUrl);
    assert.equal(fixtureAdapter.resolveGitleaksConfigPath(), null, "sanity: fixture must resolve to no config at all");

    const result = await fixtureAdapter.run({
      rootDir: scanRootDir,
      config: { binaryPath: join(scanRootDir, "unused-fake-gitleaks") },
      spawnFn: () => { throw new Error("must not spawn gitleaks when no config resolved at all"); },
      timeoutMs: 5000,
    });
    assert.equal(result.status, "SKIPPED");
    assert.equal(result.classification, "success");
    assert.deepEqual(result.findings, []);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
    rmSync(scanRootDir, { recursive: true, force: true });
  }
});

test("run() matches a content-v1 authority against the detached snapshot's absolute finding path", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-snapshot-authority-"));
  const candidatePath = join(rootDir, "backlog", "fixture.txt");
  const reportFinding = {
    File: candidatePath,
    RuleID: "fixture-rule",
    StartLine: 7,
    StartColumn: 3,
    Secret: "fixture-secret-value",
    Description: "fixture finding",
  };
  try {
    mkdirSync(join(rootDir, "backlog"), { recursive: true });
    writeFileSync(candidatePath, "fixture-only content\n");
    const authorityFinding = { ...reportFinding, File: "backlog/fixture.txt" };
    writeFileSync(join(rootDir, ".gitleaksignore"), `${gitleaksContentAuthorityLine(authorityFinding)}\n`);
    const spySpawn = (cmd, args) => {
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify([reportFinding]));
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "PASS");
    assert.equal(result.findings.length, 0);
    assert.equal(result.ignored.findingCount, 1);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// ===============================================================================================
// Near-miss diagnostic + repair command (NVA-GLFP-1) -- a stale `.gitleaksignore` entry (same
// path+rule+column, different line) must say so explicitly and name the exact repair command; a
// genuine new finding (no entry at that location at all) must stay silent about it.
// ===============================================================================================

test("run() flags a near-miss: a .gitleaksignore entry exists for the same path+rule+column but a different line, and names both lines plus the literal repair command", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-nearmiss-"));
  try {
    const relPath = "backlog/fixture-nearmiss.txt";
    mkdirSync(join(rootDir, "backlog"), { recursive: true });
    writeFileSync(join(rootDir, relPath), "fixture content\n");
    // Stale entry: recorded at line 10, but edits moved the same finding down to line 55.
    const staleFinding = { File: relPath, RuleID: "fixture-rule", StartLine: 10, StartColumn: 4, Secret: "fixture-secret-value-a" };
    writeFileSync(join(rootDir, ".gitleaksignore"), `${gitleaksContentAuthorityLine(staleFinding)}\n`);
    // The SAME secret moved to another line: only that is a stale suppression; a different secret is a new finding (PO 2026-10-21).
    const liveFinding = { File: join(rootDir, relPath), RuleID: "fixture-rule", StartLine: 55, StartColumn: 4, Secret: "fixture-secret-value-a", Description: "fixture finding" };
    const spySpawn = (cmd, args) => {
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify([liveFinding]));
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "FINDINGS", "the stale entry must NOT suppress the finding -- going inert stays the safe direction");
    assert.equal(result.findings.length, 1);
    const msg = result.findings[0].msg;
    assert.match(msg, /stale/i);
    assert.match(msg, /line 10/, "must name the entry's recorded line");
    assert.match(msg, /line 55/, "must name the finding's current line");
    assert.match(msg, /gitleaks-repair-ignore\.mjs/, "must name the repair command literally");
    // The repair command is rendered break-safe: its path and rule operands are shell-quoted.
    assert.match(msg, /--path '?backlog\/fixture-nearmiss\.txt'?/);
    assert.match(msg, /--rule '?fixture-rule'?/);
    assert.match(msg, /--column 4/);
    assert.match(msg, /--old-line 10/);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("run() does NOT add the near-miss diagnostic when no .gitleaksignore entry exists at that path+rule+column at all (genuine new finding stays exactly as loud)", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-genuine-"));
  try {
    const relPath = "backlog/fixture-genuine.txt";
    mkdirSync(join(rootDir, "backlog"), { recursive: true });
    writeFileSync(join(rootDir, relPath), "fixture content\n");
    // The only ignore entry present is for an unrelated path -- proves the check is scoped to a
    // real same-location match, not "some entry exists somewhere in the file".
    const unrelatedFinding = { File: "backlog/unrelated.txt", RuleID: "fixture-rule", StartLine: 1, StartColumn: 1, Secret: "fixture-secret-value-c" };
    writeFileSync(join(rootDir, ".gitleaksignore"), `${gitleaksContentAuthorityLine(unrelatedFinding)}\n`);
    const liveFinding = { File: join(rootDir, relPath), RuleID: "fixture-rule", StartLine: 20, StartColumn: 4, Secret: "fixture-secret-value-d", Description: "fixture finding" };
    const spySpawn = (cmd, args) => {
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify([liveFinding]));
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(result.status, "FINDINGS");
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].msg, "fixture finding", "no diagnostic text appended -- must stay byte-identical to the original message");
    assert.doesNotMatch(result.findings[0].msg, /gitleaks-repair-ignore/);
    assert.doesNotMatch(result.findings[0].msg, /stale/i);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("gitleaks-repair-ignore.mjs's repairStaleIgnoreEntry() recomputes a stale entry in place, and the scan then accepts it", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-repair-"));
  try {
    const relPath = "backlog/fixture-repair.txt";
    mkdirSync(join(rootDir, "backlog"), { recursive: true });
    writeFileSync(join(rootDir, relPath), "fixture content\n");
    const staleFinding = { File: relPath, RuleID: "fixture-rule", StartLine: 3, StartColumn: 7, Secret: "fixture-secret-value-e" };
    const preexistingEntry = "content-v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:backlog/other.txt:fixture-rule:1:1";
    writeFileSync(join(rootDir, ".gitleaksignore"), `${preexistingEntry}\n${gitleaksContentAuthorityLine(staleFinding)}\n`);
    const liveFinding = { File: join(rootDir, relPath), RuleID: "fixture-rule", StartLine: 48, StartColumn: 7, Secret: "fixture-secret-value-e", Description: "fixture finding" };
    const spySpawn = (cmd, args) => {
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify([liveFinding]));
      return { status: 0, stdout: "", stderr: "", error: null };
    };

    const before = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(before.status, "FINDINGS", "sanity: the stale entry must not already suppress the moved finding");

    const repairResult = await repairStaleIgnoreEntry({
      rootDir,
      path: relPath,
      rule: "fixture-rule",
      column: 7,
      oldLine: 3,
      spawnFn: spySpawn,
      binaryPath: join(rootDir, "unused-fake-gitleaks"),
    });
    assert.equal(repairResult.ok, true, `expected repair to succeed: ${repairResult.reason ?? ""}`);
    assert.equal(repairResult.oldLine, 3);
    assert.equal(repairResult.newLine, 48);

    const rewritten = readFileSync(join(rootDir, ".gitleaksignore"), "utf8");
    assert.ok(rewritten.includes(preexistingEntry), "the unrelated pre-existing entry must be left untouched");
    assert.equal(rewritten.includes(gitleaksContentAuthorityLine(staleFinding)), false, "the stale entry itself must be gone");

    const after = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
    assert.equal(after.status, "PASS", `expected the repaired entry to now suppress the finding, got ${after.status} (${JSON.stringify(after.findings)})`);
    assert.equal(after.ignored.findingCount, 1);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("repairStaleIgnoreEntry() refuses when no entry matches path+rule+column+old-line (nothing to repair, never guesses)", async () => {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-repair-noop-"));
  try {
    writeFileSync(join(rootDir, ".gitleaksignore"), "content-v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:backlog/other.txt:fixture-rule:1:1\n");
    const result = await repairStaleIgnoreEntry({
      rootDir,
      path: "backlog/nonexistent.txt",
      rule: "fixture-rule",
      column: 7,
      oldLine: 3,
      spawnFn: () => { throw new Error("must not spawn gitleaks when there is nothing to repair"); },
      binaryPath: join(rootDir, "unused-fake-gitleaks"),
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /nothing to repair/);
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

// C68 D11 (carried from D6 item 3): every hit gets its OWN repair selector. Two hits in one column, or two hits of one value, used to print
// no hint for the second hit, or the same `--old-line` twice.
async function nearMissFixture(prefix, staleFindings, liveFindings, { extraEntries = [] } = {}) {
  const rootDir = mkdtempSync(join(tmpdir(), prefix));
  const relPath = "backlog/fixture-multi.txt";
  mkdirSync(join(rootDir, "backlog"), { recursive: true });
  writeFileSync(join(rootDir, relPath), "fixture content\n");
  writeFileSync(join(rootDir, ".gitleaksignore"), `${[...staleFindings.map((f) => gitleaksContentAuthorityLine({ File: relPath, RuleID: "fixture-rule", StartColumn: 4, ...f })), ...extraEntries].join("\n")}\n`);
  const live = liveFindings.map((f) => ({ File: join(rootDir, relPath), RuleID: "fixture-rule", StartColumn: 4, Description: "fixture finding", ...f }));
  const spySpawn = (cmd, args) => {
    writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify(live));
    return { status: 0, stdout: "", stderr: "", error: null };
  };
  const result = await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
  return { rootDir, relPath, result, spySpawn };
}
const oldLinesOf = (findings) => findings.map((finding) => [...finding.msg.matchAll(/--old-line (\d+)/gu)].map((m) => Number(m[1])));

test("C68 D11: two hits in one column with different values each print their own repair selector (the second is not silent)", async () => {
  const { rootDir, result } = await nearMissFixture("gitleaks-two-values-",
    [{ StartLine: 3, Secret: "fixture-secret-value-a" }, { StartLine: 7, Secret: "fixture-secret-value-b" }],
    [{ StartLine: 40, Secret: "fixture-secret-value-a" }, { StartLine: 50, Secret: "fixture-secret-value-b" }]);
  try {
    assert.equal(result.status, "FINDINGS");
    assert.equal(result.findings.length, 2);
    assert.deepEqual(oldLinesOf(result.findings), [[3, 3], [7, 7]], "each hit names the stale entry that carries ITS value, in both printed commands that take --old-line");
    assert.match(result.findings[0].msg, /--line 40 /);
    assert.match(result.findings[1].msg, /--line 50 /);
    // Every printed selector set is one the repair CLI accepts (parseArgv is the CLI's own closed grammar).
    for (const finding of result.findings) {
      const commands = [...finding.msg.matchAll(/node plugins\/pipeline-core\/scripts\/gitleaks-repair-ignore\.mjs (.*?--reviewed-value-file scratch\/reviewed-domain\.txt)/gu)].map((m) => m[1]);
      assert.equal(commands.length, 3);
      for (const command of commands) assert.doesNotThrow(() => parseArgv(command.split(" ").map((token) => token.replace(/^'|'$/gu, ""))), command);
    }
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

test("C68 D11: two hits of one value claim two different stale entries, never the same --old-line twice", async () => {
  const { rootDir, result } = await nearMissFixture("gitleaks-one-value-",
    [{ StartLine: 3, Secret: "fixture-secret-value-a" }, { StartLine: 7, Secret: "fixture-secret-value-a" }],
    [{ StartLine: 40, Secret: "fixture-secret-value-a" }, { StartLine: 50, Secret: "fixture-secret-value-a" }]);
  try {
    assert.equal(result.findings.length, 2);
    const [first, second] = oldLinesOf(result.findings).map((lines) => new Set(lines));
    assert.equal(first.size, 1);
    assert.equal(second.size, 1);
    assert.notEqual([...first][0], [...second][0], "the two hits must not name the same entry");
    assert.deepEqual([...first, ...second].sort((a, b) => a - b), [3, 7]);
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

test("C68 D11: an entry that already suppresses one hit exactly is not offered as the stale entry of another hit", async () => {
  const { rootDir, result } = await nearMissFixture("gitleaks-claimed-",
    [{ StartLine: 40, Secret: "fixture-secret-value-a" }],
    [{ StartLine: 40, Secret: "fixture-secret-value-a" }, { StartLine: 50, Secret: "fixture-secret-value-a" }]);
  try {
    assert.equal(result.ignored.findingCount, 1);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].msg, "fixture finding", "no stale entry is left for the second hit, so it stays a plain finding");
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

test("C68 D11: the repair takes the hit the gate names when two live findings share one column (the printed selector is accepted)", async () => {
  const { rootDir, relPath, spySpawn } = await nearMissFixture("gitleaks-repair-two-",
    [{ StartLine: 3, Secret: "fixture-secret-value-a" }, { StartLine: 7, Secret: "fixture-secret-value-b" }],
    [{ StartLine: 40, Secret: "fixture-secret-value-a" }, { StartLine: 50, Secret: "fixture-secret-value-b" }]);
  try {
    const common = { rootDir, path: relPath, rule: "fixture-rule", column: 4, spawnFn: spySpawn, binaryPath: join(rootDir, "unused-fake-gitleaks") };
    const ambiguous = await repairStaleIgnoreEntry({ ...common, oldLine: 3 });
    assert.equal(ambiguous.ok, false, "without a line to name the hit the repair still refuses as ambiguous");
    assert.match(ambiguous.reason, /ambiguous/);
    const second = await repairStaleIgnoreEntry({ ...common, oldLine: 7, expectedLine: 50 });
    assert.equal(second.ok, true, second.reason);
    assert.equal(second.newLine, 50);
    const first = await repairStaleIgnoreEntry({ ...common, oldLine: 3, expectedLine: 40 });
    assert.equal(first.ok, true, first.reason);
    assert.equal(first.newLine, 40);
  } finally { rmSync(rootDir, { recursive: true, force: true }); }
});

// ===============================================================================================
// Environment-gated reproduction -- real gitleaks + a real detached-worktree cross-branch fixture
// ===============================================================================================

function gitUsable() {
  try {
    return spawnSync("git", ["--version"], { encoding: "utf8", shell: false }).status === 0;
  } catch {
    return false;
  }
}

// Mirror the runner's own production trust probe (resolveTrustedSystemExecutable) rather than a
// raw PATH walk: this is the exact capability-probe-gating convention security-scan.mjs uses to
// decide whether a real scanner may run. When no trusted gitleaks binary (or no git) is resolvable
// -- e.g. CI without the tool -- the test SKIPS cleanly with a stated reason; it never fails or
// errors for genuine tool-absence. The skip path is the only sanctioned green-without-running case.
const gitleaksProbe = resolveTrustedSystemExecutable("gitleaks");
const reproSkip = !gitleaksProbe.ok
  ? `no trusted gitleaks binary resolvable on host (status=${gitleaksProbe.status}); real cross-branch reproduction needs one`
  : !gitUsable()
    ? "git is not spawnable on host; real cross-branch reproduction needs a working git"
    : false;

// Rule-config regression needs only a real gitleaks binary (no git worktree involved).
const gitleaksOnlySkip = !gitleaksProbe.ok
  ? `no trusted gitleaks binary resolvable on host (status=${gitleaksProbe.status}); rule-config regression needs one`
  : false;

// ===============================================================================================
// Path-scoped rule-config regression (PHX-WP-GITLEAKS-RULE-SCOPE) -- proves run()'s new fixed
// `--config <repo-root>/.gitleaks.toml` wiring actually narrows sentry-access-token/generic-api-key
// to backlog/transitions.ndjson ONLY, using the real gitleaks binary and the real, delivered
// .gitleaks.toml (never a synthetic/fixture config -- this exercises exactly what production runs).
// ===============================================================================================

test(
  "run() wires the repo's .gitleaks.toml: a ledger-shaped amendment line at backlog/transitions.ndjson produces no sentry-access-token finding, while the identical secret-shaped string elsewhere still does (real gitleaks binary)",
  { skip: gitleaksOnlySkip },
  async () => {
    // A real reachability-amendment-shaped line (four bare 64-hex-character SHA-256 digests),
    // the exact shape documented in backlog/2026-08-08-the-hash-chained-ledger-collides-
    // permanently-with-the-secret-scanner.md. `supersedesEntryHash`'s value is the literal that
    // trips gitleaks' `sentry-access-token` rule (empirically confirmed while designing this fix).
    const amendmentLine = `${JSON.stringify({
      actor: "hotfix-047-reachability-repair",
      at: "2026-07-30",
      entryHash: "7b7a0fe4ec4551933201bb4bc356fbb23e744ac23af8deda061a794400386ac7",
      evidence: {
        commit: "83640cec22d494d227eebc82929370277ce926b9",
        kind: "reachability-amendment",
        reference: "backlog/items/2026-07-23-elephant-direct-implementation-under-afk-authorization.md",
        referenceBlobOid: "708c5c05b1868b616e0d56974da4316bf6fc43d5",
        referenceSha256: "90ba0093cf0494ce44c3f1c7cdb207cff0813c55c3a11eac5f2cebc46e701024",
        // C28: the secret-shaped literal is assembled at run time so the repository scan does not see it in this file (the written content is unchanged).
        supersedesEntryHash: ["84d2128467224ca61aa980c088e92473", "b9dda27959ecd29600cf8d4a72b83d3b"].join(""),
        supersedesSequence: 39,
      },
      from: "open",
      id: "pipeline.elephant-direct-implementation-under-afk-authorization",
      previousHash: "48d371f383d42919d565cdb3caab6e4f51ba9803d1fbbfd29c0e44339fe32a5e",
      reason: "Append reachable evidence for historical event 39 without rewriting it or changing item status.",
      schema: "pipeline.backlog-transition.v1",
      sequence: 42,
      to: "open",
    })}\n`;

    const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-rule-scope-"));
    try {
      mkdirSync(join(rootDir, "backlog"), { recursive: true });
      mkdirSync(join(rootDir, "other"), { recursive: true });
      // Ledger path: must produce zero sentry-access-token findings once .gitleaks.toml is wired in.
      writeFileSync(join(rootDir, "backlog", "transitions.ndjson"), amendmentLine);
      // Control: the IDENTICAL secret-shaped content, at a DIFFERENT path -- the load-bearing proof
      // that the allowlist stayed scoped to backlog/transitions.ndjson and did not weaken the rule
      // anywhere else.
      // C22B (QG-04, restated in place, nothing weakened): the line carries a Pipeline schema id, and its digests are exactly the bare digests under key-shaped names that the adapter's
      // generated-digest field exception now discounts (a finding in a digest field of a Pipeline schema file). This control proves the CONFIG allowlist stays path-scoped, so its copy
      // carries a foreign schema id and is otherwise identical; the exception covering the Pipeline-schema copy is pinned by the C22B cases below.
      writeFileSync(join(rootDir, "other", "copy.ndjson"), amendmentLine.replace("pipeline.backlog-transition.v1", "vendor.backlog-transition.v1"));

      const result = await run({ rootDir, config: { binaryPath: gitleaksProbe.path }, timeoutMs: 20000 });
      assert.equal(result.status, "FINDINGS", `expected the control file to still trip a finding, got ${result.status} (${result.reason ?? ""})`);

      const ledgerFindings = result.findings.filter((f) => f.path === "backlog/transitions.ndjson" && f.rule === "sentry-access-token");
      assert.equal(ledgerFindings.length, 0, `backlog/transitions.ndjson must produce zero sentry-access-token findings once .gitleaks.toml is wired in, got: ${JSON.stringify(ledgerFindings)}`);

      const controlFindings = result.findings.filter((f) => f.path === "other/copy.ndjson" && f.rule === "sentry-access-token");
      assert.equal(controlFindings.length, 1, `other/copy.ndjson (identical secret-shaped content, different path) must still trip sentry-access-token -- proof the allowlist did not weaken the rule elsewhere, got: ${JSON.stringify(controlFindings)}`);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  },
);

test(
  "run() wires the repo's .gitleaks.toml: the course key of the tool-written lineage and delta-request files is exempt, every other finding stays (PF-99, real gitleaks binary)",
  { skip: gitleaksOnlySkip },
  async () => {
    // C28: both secret-shaped literals are assembled at run time so the repository scan does not see them in this file (the written content is unchanged).
    const courseKey = ["385cb38d0123456789abcdef", "0123456789abcdef0123456789abcdef01238c64"].join("");
    const courseLine = `${JSON.stringify({ course: { courseKey, reviewRound: 1 }, verdict: "FAIL" })}\n`;
    const tokenLine = `${JSON.stringify({ course: { courseKey }, token: ["gh", "p_aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5"].join("") })}\n`;
    const lineageName = `critic-lineage-${"a".repeat(64)}.json`;
    const deltaName = `critic-delta-request-${"b".repeat(64)}.json`;
    const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-course-key-"));
    try {
      const evidence = join(rootDir, "specs", "feat-x", "evidence");
      mkdirSync(evidence, { recursive: true });
      mkdirSync(join(rootDir, "other"), { recursive: true });
      writeFileSync(join(evidence, lineageName), courseLine);
      writeFileSync(join(evidence, deltaName), courseLine);
      writeFileSync(join(evidence, `critic-lineage-${"c".repeat(64)}.json`), tokenLine);
      writeFileSync(join(evidence, "notes.json"), courseLine);
      writeFileSync(join(rootDir, "other", lineageName), courseLine);

      const result = await run({ rootDir, config: { binaryPath: gitleaksProbe.path }, timeoutMs: 20000 });
      const seen = result.findings.map((f) => `${f.path} [${f.rule}]`).sort();
      assert.deepEqual(seen, [
        `other/${lineageName} [generic-api-key]`,
        `specs/feat-x/evidence/critic-lineage-${"c".repeat(64)}.json [github-pat]`,
        "specs/feat-x/evidence/notes.json [generic-api-key]",
      ], "only the course key in the two tool-written file shapes is exempt: a token in the same file, the same line in another file and the same line in a look-alike name keep their findings");
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  },
);

test(
  "run() wires the repo's .gitleaks.toml: a held-patch evidence copy is exempt for the four fixture rules, the same text in a non-patch file there and in a patch elsewhere keeps its finding (candidate 28b, real gitleaks binary)",
  { skip: gitleaksOnlySkip },
  async () => {
    // The token is assembled at run time so the repository scan does not see it in this file.
    const tokenLine = `+${JSON.stringify({ token: ["gh", "p_aB3dE5fG7hI9jK1lM3nO5pQ7rS9tU1vW3xY5"].join("") })}\n`;
    const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-held-patch-"));
    try {
      const held = join(rootDir, "specs", "feat-x", "evidence", "held-patches");
      mkdirSync(join(held, "chain"), { recursive: true });
      mkdirSync(join(rootDir, "other"), { recursive: true });
      writeFileSync(join(held, "chain", "01-abc.patch"), tokenLine);
      writeFileSync(join(held, "notes.json"), tokenLine);
      writeFileSync(join(rootDir, "other", "01-abc.patch"), tokenLine);

      const result = await run({ rootDir, config: { binaryPath: gitleaksProbe.path }, timeoutMs: 20000 });
      const seen = result.findings.map((f) => `${f.path} [${f.rule}]`).sort();
      assert.deepEqual(seen, [
        "other/01-abc.patch [github-pat]",
        "specs/feat-x/evidence/held-patches/notes.json [github-pat]",
      ], "only a .patch file inside a held-patches folder is exempt: the same line in another file there and in a patch elsewhere keeps its finding");
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  },
);

test(
  "run() wires the repo's .gitleaks.toml: bare hex digests written by the close (audit bundle, State file) are exempt, a real key there and the same digest elsewhere keep their findings (candidate 16a, real gitleaks binary)",
  { skip: gitleaksOnlySkip },
  async () => {
    const digest = "385cb38d0123456789abcdef0123456789abcdef0123456789abcdef01238c64";
    const oid = "83640cec22d494d227eebc82929370277ce926b9";
    const digestLine = `${JSON.stringify({ courseKey: digest, previousEntrySha256: digest })}\n`;
    const realKeyLine = `${JSON.stringify({ apiKey: ["Zx9Qm4Lp7Rt2", "Vb6Nc8Hd3Jf5Ks1Wg0Ya"].join("") })}\n`;
    const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-close-digests-"));
    try {
      const bundle = join(rootDir, "audit-bundles", "feat-x", oid, "artifacts");
      mkdirSync(bundle, { recursive: true });
      mkdirSync(join(rootDir, "audit-bundles", "feat-x", "not-a-commit"), { recursive: true });
      mkdirSync(join(rootDir, "project"), { recursive: true });
      mkdirSync(join(rootDir, "other"), { recursive: true });
      writeFileSync(join(bundle, "006-candidate-evidence.json"), digestLine);
      writeFileSync(join(bundle, "007-notes.json"), realKeyLine);
      // A 32-hex packet id (a consumer's Critic packet ids) is as much a close-written digest as a SHA-256.
      const packetId = ["9f86d081884c7d65", "9a2feaa0c55ad015"].join("");
      writeFileSync(join(bundle, "008-packet.json"), `${JSON.stringify({ packetKey: packetId, packetToken: packetId })}\n`);
      writeFileSync(join(rootDir, "other", "packet.json"), `${JSON.stringify({ packetKey: packetId, packetToken: packetId })}\n`);
      writeFileSync(join(rootDir, "project", "pipeline-state.json"), digestLine);
      writeFileSync(join(rootDir, "other", "pipeline-state.json"), digestLine);
      writeFileSync(join(rootDir, "audit-bundles", "feat-x", "not-a-commit", "006.json"), digestLine);

      const result = await run({ rootDir, config: { binaryPath: gitleaksProbe.path }, timeoutMs: 20000 });
      const seen = result.findings.map((f) => f.path);
      assert.equal(seen.includes(`audit-bundles/feat-x/${oid}/artifacts/006-candidate-evidence.json`), false, "the digest inside a commit-addressed bundle is exempt");
      assert.equal(seen.includes("project/pipeline-state.json"), false, "the digest in the State file is exempt");
      assert.equal(seen.includes(`audit-bundles/feat-x/${oid}/artifacts/007-notes.json`), true, "a real key inside the bundle keeps its finding");
      assert.equal(seen.includes(`audit-bundles/feat-x/${oid}/artifacts/008-packet.json`), false, "a 32-hex packet id inside a commit-addressed bundle is exempt");
      assert.equal(seen.includes("other/packet.json"), true, "the same 32-hex id at another path keeps its finding (proves the control is detectable at all)");
      assert.equal(seen.includes("other/pipeline-state.json"), true, "the same digest at another path keeps its finding");
      assert.equal(seen.includes("audit-bundles/feat-x/not-a-commit/006.json"), true, "a bundle-looking path that is not commit-addressed keeps its finding");
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  },
);

test(
  "reproduction: bare `detect` leaks a sibling branch's secret from a detached worktree; --no-git closes it (real gitleaks + git, env-gated)",
  { skip: reproSkip },
  async () => {
    const gitleaksBin = gitleaksProbe.path;
    const parent = mkdtempSync(join(tmpdir(), "gitleaks-xbranch-repro-"));
    const repoDir = join(parent, "repo");
    const worktreeDir = join(parent, "candidate-worktree"); // git creates this; must not pre-exist
    mkdirSync(repoDir, { recursive: true });

    const git = (...args) => {
      const r = spawnSync("git", args, { cwd: repoDir, encoding: "utf8", shell: false });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
      return (r.stdout || "").trim();
    };
    const runReal = (extraArgs, reportName) => {
      const reportPath = join(parent, reportName);
      const args = ["detect", "--source", worktreeDir, ...extraArgs, "--report-format", "json", "--report-path", reportPath, "--no-banner", "--exit-code", "0"];
      const r = spawnSync(gitleaksBin, args, { cwd: worktreeDir, encoding: "utf8", shell: false });
      assert.equal(r.status, 0, `gitleaks exited ${r.status} (expected 0 via --exit-code 0): ${(r.stderr || "").slice(0, 400)}`);
      return JSON.parse(readFileSync(reportPath, "utf8"));
    };

    try {
      // Branch B (the candidate): one benign commit, NO secret in its tree.
      git("init", "-q", "-b", "candidate");
      git("config", "user.name", "Gitleaks Repro Fixture");
      git("config", "user.email", "gitleaks-repro@example.invalid");
      writeFileSync(join(repoDir, "readme.txt"), "ordinary project readme, no credentials here\n");
      git("add", "-A");
      git("commit", "-qm", "candidate base (branch B) -- no secret in tree");
      const candidateCommit = git("rev-parse", "HEAD");

      // Branch A: a sibling branch, NOT an ancestor of the candidate, whose commit adds a file
      // with an obvious, gitleaks-detectable, clearly-fixture-only secret-shaped token. Models a
      // secret that only ever lived on an unrelated local branch (the real bug: sprint-nova-codex).
      git("checkout", "-q", "-b", "sibling-leak");
      // FIXTURE-ONLY fake Slack-bot-token shape, assembled from fragments at RUNTIME so that no
      // contiguous secret-shaped literal is ever committed to a tracked source file -- this repo's
      // own --no-git candidate-tree scan would otherwise (correctly) flag THIS very test. The bytes
      // written to the sibling file are identical to a real-shaped token, so gitleaks still detects
      // it there; only the on-disk representation of THIS test source is kept scanner-clean.
      const fixtureToken = ["xoxb", "1234567890", "1234567890123", "aBcDeFgHiJkLmNoPqRsTuVwX"].join("-");
      writeFileSync(join(repoDir, "sibling-secret.txt"), `slack_bot_token = "${fixtureToken}"\n`);
      git("add", "-A");
      git("commit", "-qm", "secret on sibling branch A (never merged into the candidate)");
      git("checkout", "-q", "candidate");

      // Sanity: branch A must NOT be an ancestor of the candidate, else B's own tree would carry it.
      const isAncestor = spawnSync("git", ["merge-base", "--is-ancestor", "sibling-leak", "candidate"], { cwd: repoDir, shell: false }).status === 0;
      assert.equal(isAncestor, false, "fixture invalid: sibling-leak must not be an ancestor of the candidate");

      // Materialize exactly like security-scan.mjs's materializeCandidate(): a detached worktree at
      // the candidate commit, sharing the repo's .git object database (that sharing is the root cause).
      git("worktree", "add", "--detach", worktreeDir, candidateCommit, "-q");

      // OLD invocation (no --no-git): must surface branch A's secret via the shared object DB --
      // proves the cross-branch bug reproduces on this real binary.
      const oldFindings = runReal([], "report-old.json");
      assert.ok(oldFindings.length >= 1, `OLD invocation must reproduce the cross-branch leak (>=1 finding), got ${oldFindings.length}`);
      assert.ok(
        oldFindings.some((f) => (f.File || "").includes("sibling-secret.txt")),
        `OLD invocation must attribute a finding to branch A's file, got: ${JSON.stringify(oldFindings.map((f) => f.File))}`,
      );

      // NEW invocation (--no-git): scans only the candidate tree's actual files (readme only) -- the
      // sibling-branch secret is not on disk, so it must produce zero findings. This is the fix.
      const newFindings = runReal(["--no-git"], "report-new.json");
      assert.equal(newFindings.length, 0, `NEW invocation (--no-git) must not surface any cross-branch finding, got: ${JSON.stringify(newFindings)}`);
    } finally {
      // Unconditional cleanup (including on assertion failure): deregister the worktree, then remove
      // the whole temp tree. Never leave a stray worktree registered on the host.
      try { spawnSync("git", ["worktree", "remove", "--force", worktreeDir], { cwd: repoDir, shell: false }); } catch { /* best-effort */ }
      try { rmSync(parent, { recursive: true, force: true }); } catch { /* best-effort */ }
    }
  },
);

// ===============================================================================================
// C22B (CGF-06, AC-108): a finding is discounted ONLY when it lies in a digest field of a file with a
// known Pipeline schema. Findings are injected the way the cases above inject them (a spy spawn writes
// the report); digests are built at runtime so this source holds no key-shaped literal of its own.
// ===============================================================================================
const DG_POLICY = "pipeline.gitleaks-generated-digest-field.v1";
const dg32 = "3f7f".repeat(8);
const dg64 = "a1b2".repeat(16);
const dgFinding = (file, line, secret, key, extra = {}) => ({
  File: file, RuleID: "generic-api-key", StartLine: line, EndLine: line, StartColumn: 3, EndColumn: 3 + key.length + secret.length,
  Match: `"${key}": "${secret}`, Secret: secret, Description: "Generic API Key", ...extra,
});
async function scanInjected(files, buildFindings) {
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-digest-field-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(dirname(join(rootDir, rel)), { recursive: true });
      writeFileSync(join(rootDir, rel), content);
    }
    const findings = buildFindings(rootDir);
    const spySpawn = (cmd, args) => {
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify(findings));
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return await run({ rootDir, config: { binaryPath: join(rootDir, "unused-fake-gitleaks") }, spawnFn: spySpawn, timeoutMs: 5000 });
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
}
const dgEvent = (extra = {}, schema = "pipeline.human-guard-event.v1") => JSON.stringify({ schema, id: "evt-1", idempotencyKey: dg32, scopeKey: dg64, ...extra }, null, 2);

test("C22B a key-shaped bare digest of a Pipeline schema file is discounted, stays accounted under its own policy, and the absolute path gitleaks reports resolves", async () => {
  const result = await scanInjected({ "evidence/event.json": dgEvent() }, (root) => [
    dgFinding(join(root, "evidence", "event.json"), 4, dg32, "idempotencyKey"),
    dgFinding(join(root, "evidence", "event.json"), 5, dg64, "scopeKey"),
  ]);
  assert.equal(result.status, "PASS");
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.discounted, { policy: DG_POLICY, findingCount: 2 });
  assert.equal(result.ignored.findingCount, 0, "the exact-match authority count is untouched");
});

test("C22B CRLF line ends, a byte-order mark and compact one-line JSON locate the same field; a finding that does not name its key on a line with two equal digests stays", async () => {
  const pretty = `﻿${dgEvent().replace(/\n/gu, "\r\n")}`;
  const compact = JSON.stringify({ schema: "pipeline.human-guard-event.v1", idempotencyKey: dg32, scopeKey: dg32 });
  const result = await scanInjected({ "a/pretty.json": pretty, "a/compact.json": compact }, (root) => [
    dgFinding(join(root, "a", "pretty.json"), 4, dg32, "idempotencyKey"),
    dgFinding(join(root, "a", "compact.json"), 1, dg32, "scopeKey"),
    dgFinding(join(root, "a", "compact.json"), 1, dg32, "idempotencyKey", { Match: dg32 }),
  ]);
  assert.equal(result.discounted.findingCount, 2);
  assert.equal(result.findings.length, 1, "two fields hold this digest on one line and the match text does not say which: not exactly one field, so it blocks");
  assert.equal(result.status, "FINDINGS");
});

test("C22B a repository-relative finding path (the form a relative report gives) is read from the root too", async () => {
  const result = await scanInjected({ "evidence/event.json": dgEvent() }, () => [dgFinding("evidence/event.json", 4, dg32, "idempotencyKey")]);
  assert.equal(result.discounted.findingCount, 1);
  assert.equal(result.status, "PASS");
});

test("C22B a key-shaped value that is not a bare lower-case digest in a Pipeline schema file still blocks, and a real credential next to a digest is not excused", async () => {
  const text = dgEvent({ token: "not-a-digest-but-a-long-looking-value", password: dg64.toUpperCase(), apiKey: `${dg32}ab-extra` });
  const result = await scanInjected({ "evidence/event.json": text }, (root) => {
    const file = join(root, "evidence", "event.json");
    return [
      dgFinding(file, 4, dg32, "idempotencyKey"),
      dgFinding(file, 6, "not-a-digest-but-a-long-looking-value", "token"),
      dgFinding(file, 7, dg64.toUpperCase(), "password"),
      dgFinding(file, 8, `${dg32}ab-extra`, "apiKey"),
    ];
  });
  assert.equal(result.discounted.findingCount, 1);
  assert.deepEqual(result.findings.map((f) => f.line), [6, 7, 8]);
  assert.equal(result.status, "FINDINGS");
});

test("C22B a digest in a file with no Pipeline schema still blocks (no schema, a foreign schema, a bad schema id, an array)", async () => {
  const files = {
    "x/none.json": JSON.stringify({ idempotencyKey: dg32 }, null, 2),
    "x/foreign.json": JSON.stringify({ schema: "vendor.thing.v1", idempotencyKey: dg32 }, null, 2),
    "x/bad-id.json": JSON.stringify({ schema: "pipeline.x", idempotencyKey: dg32 }, null, 2),
    "x/array.json": JSON.stringify([{ schema: "pipeline.human-guard-event.v1", idempotencyKey: dg32 }], null, 2),
  };
  const result = await scanInjected(files, (root) => [
    dgFinding(join(root, "x", "none.json"), 2, dg32, "idempotencyKey"),
    dgFinding(join(root, "x", "foreign.json"), 3, dg32, "idempotencyKey"),
    dgFinding(join(root, "x", "bad-id.json"), 3, dg32, "idempotencyKey"),
    dgFinding(join(root, "x", "array.json"), 4, dg32, "idempotencyKey"),
  ]);
  assert.equal(result.discounted.findingCount, 0);
  assert.equal(result.findings.length, 4);
});

test("C22B a digest in a field the classifier does not name as a digest field still blocks (embedded in a longer value, in a key, on another line, or in a nested string of an array)", async () => {
  const text = JSON.stringify({ schema: "pipeline.human-guard-event.v1", note: `prefix ${dg32} suffix`, [dg64]: "x", list: [dg32], idempotencyKey: dg32 }, null, 2);
  const result = await scanInjected({ "evidence/event.json": text }, (root) => {
    const file = join(root, "evidence", "event.json");
    return [
      dgFinding(file, 3, dg32, "note"),
      dgFinding(file, 4, dg64, dg64),
      dgFinding(file, 6, dg32, "list"),
      dgFinding(file, 2, dg32, "idempotencyKey"),
    ];
  });
  assert.equal(result.discounted.findingCount, 0, "the only digest-valued field is on line 8, not on any reported line");
  assert.equal(result.findings.length, 4);
});

test("C22B an unreadable, missing, non-JSON, oversized, outside-the-root or directory path still blocks", async () => {
  const outside = mkdtempSync(join(tmpdir(), "gitleaks-digest-outside-"));
  try {
    writeFileSync(join(outside, "event.json"), dgEvent());
    const result = await scanInjected({ "x/text.json": `not json ${dg32}`, "x/big.json": `${dgEvent()}${" ".repeat(5 * 1024 * 1024)}`, "x/dir.json/keep.txt": "d" }, (root) => [
      dgFinding(join(root, "x", "missing.json"), 4, dg32, "idempotencyKey"),
      dgFinding(join(root, "x", "text.json"), 1, dg32, "idempotencyKey"),
      dgFinding(join(root, "x", "big.json"), 4, dg32, "idempotencyKey"),
      dgFinding(join(root, "x", "dir.json"), 1, dg32, "idempotencyKey"),
      dgFinding(join(outside, "event.json"), 4, dg32, "idempotencyKey"),
      { ...dgFinding("x/text.json", 1, dg32, "idempotencyKey"), File: 7 },
    ]);
    assert.equal(result.discounted.findingCount, 0);
    assert.equal(result.findings.length, 6);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

test("C22B through the real scan runner the discounted count reaches the v1 scanner entry and the printed scanner line; a line without a discount reads as before", async () => {
  const { chmodSync } = await import("node:fs");
  const { formatScannerLine, runSecurityScan } = await import("../security-scan.mjs");
  const parent = mkdtempSync(join(tmpdir(), "gitleaks-digest-runner-"));
  try {
    const root = join(parent, "root");
    const git = (...args) => { const r = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); };
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n\nsecurity:\n  scanners:\n    gitleaks:\n      enabled: true\n    osv-scanner:\n      enabled: false\n    semgrep:\n      enabled: false\n    license-check:\n      enabled: false\n");
    writeFileSync(join(root, "evidence", "event.json"), dgEvent());
    git("init", "-q");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("remote", "add", "origin", "https://example.invalid/pipeline/fixture.git");
    git("add", "-A");
    git("commit", "-qm", "fixture");
    // A fixture "gitleaks": reports one finding for the digest field of the scanned snapshot, with the absolute path the real tool reports.
    const body = `import { writeFileSync } from "node:fs";
const a = process.argv.slice(2);
const source = a[a.indexOf("--source") + 1];
const secret = ${JSON.stringify(dg32)};
writeFileSync(a[a.indexOf("--report-path") + 1], JSON.stringify([{ File: source + "/evidence/event.json", RuleID: "generic-api-key", StartLine: 4, EndLine: 4, StartColumn: 3, EndColumn: 60, Match: '"idempotencyKey": "' + secret, Secret: secret, Description: "Generic API Key" }]));
process.exit(0);
`;
    const bin = join(parent, process.platform === "win32" ? "gitleaks.cmd" : "gitleaks");
    if (process.platform === "win32") { writeFileSync(join(parent, "gitleaks.mjs"), body); writeFileSync(bin, `@echo off\r\nnode "${join(parent, "gitleaks.mjs")}" %*\r\n`); }
    else { writeFileSync(bin, `#!/usr/bin/env node\n${body}`); chmodSync(bin, 0o755); }
    const { evidence, exitCode, evidenceV2, verdictV2 } = await runSecurityScan({
      rootDir: root, env: { PIPELINE_GITLEAKS_PATH: bin }, timeoutMs: 30000,
      spawnFn: (cmd, args, opts) => spawnSync(cmd, args, { ...opts, shell: process.platform === "win32" && cmd !== process.execPath }),
      assessTrustedExecutablePath: (path) => (typeof path === "string" && path.startsWith(parent) ? { ok: true, path } : { ok: false, status: "untrusted_path" }),
    });
    const entry = evidence.scanners.find((s) => s.tool === "gitleaks");
    // C72 W2-SEC (C46): the v2 verdict is the exit authority; this manifest disables osv-scanner, semgrep and license-check, whose capabilities the shipped catalogue requires, so the scan exits 2.
    // This case is about gitleaks only: the discounted digest must not add a finding (the scanner entry below stays PASS with zero findings), and the exit is the typed verdict of the disabled capabilities.
    assert.equal(exitCode, 2, "the discounted digest adds no finding; the exit is the v2 verdict of the disabled required capabilities");
    assert.equal(entry.status, "PASS");
    assert.ok(evidenceV2 && verdictV2?.verdict, "the additive accounting does not stop the v2 evidence from being built and judged (a v2 fault would otherwise only degrade to a diagnostic)");
    assert.deepEqual(entry.discounted, { policy: DG_POLICY, findingCount: 1 });
    assert.match(formatScannerLine(entry), /^gitleaks: OK \[success\] \(0 findings\) -- discounted: 1 finding\(s\) in digest fields of generated Pipeline files \(pipeline\.gitleaks-generated-digest-field\.v1\)$/u);
    assert.equal(formatScannerLine({ tool: "osv-scanner", status: "PASS", classification: "success", findingCount: 0 }), "osv-scanner: OK [success] (0 findings)");
    assert.equal(formatScannerLine({ tool: "gitleaks", status: "PASS", classification: "success", findingCount: 0, discounted: { policy: DG_POLICY, findingCount: 0 } }), "gitleaks: OK [success] (0 findings)");
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("C22B real gitleaks report shape: the digests under key-shaped names of a Pipeline schema file are discounted, the same content under a foreign schema is not (real gitleaks binary)", { skip: gitleaksOnlySkip }, async () => {
  const hex = (seed) => createHash("sha256").update(seed).digest("hex");
  const body = (schema) => JSON.stringify({ schema, id: "evt-1", idempotencyKey: hex("one").slice(0, 32), scopeKey: hex("two"), reuseKeySha256: hex("three"), courseKey: hex("four") }, null, 2);
  const rootDir = mkdtempSync(join(tmpdir(), "gitleaks-digest-real-"));
  try {
    mkdirSync(join(rootDir, "evidence"), { recursive: true });
    mkdirSync(join(rootDir, "vendor"), { recursive: true });
    writeFileSync(join(rootDir, "evidence", "event.json"), `﻿${body("pipeline.human-guard-event.v1").replace(/\n/gu, "\r\n")}`);
    writeFileSync(join(rootDir, "evidence", "compact.json"), JSON.stringify(JSON.parse(body("pipeline.human-guard-event.v1"))));
    writeFileSync(join(rootDir, "vendor", "event.json"), body("vendor.event.v1"));
    const result = await run({ rootDir, config: { binaryPath: gitleaksProbe.path }, timeoutMs: 20000 });
    const control = result.findings.filter((f) => f.path === "vendor/event.json");
    assert.ok(control.length > 0, `the control (foreign schema) must still be read as secrets by the scanner, got: ${JSON.stringify(result.findings)}`);
    assert.deepEqual(result.findings.filter((f) => f.path.startsWith("evidence/")), [], "no finding of the Pipeline schema files is left");
    assert.ok(result.discounted.findingCount > 0, "the Pipeline schema files' findings are counted, not lost");
  } finally {
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test("C22B another rule on the same digest field is untouched, and a mixed report keeps exactly the findings the exception does not cover", async () => {
  const result = await scanInjected({ "evidence/event.json": dgEvent() }, (root) => {
    const file = join(root, "evidence", "event.json");
    return [
      dgFinding(file, 4, dg32, "idempotencyKey", { RuleID: "aws-access-token" }),
      dgFinding(file, 4, dg32, "idempotencyKey"),
      dgFinding(join(root, "evidence", "other.txt"), 1, "not-a-digest-at-all-xyz", "token"),
    ];
  });
  assert.equal(result.discounted.findingCount, 1);
  assert.deepEqual(result.findings.map((f) => f.rule).sort(), ["aws-access-token", "generic-api-key"]);
  assert.equal(result.status, "FINDINGS");
});

