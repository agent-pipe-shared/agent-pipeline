#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * security-scan-v2-integration.test.mjs -- CYB-2E integration suite for the additive,
 * EXIT-NEUTRAL `pipeline.security-evidence.v2` emission wired into security-scan.mjs
 * (Option B / D9). Run: `node --test plugins/pipeline-core/scripts/security-scan-v2-integration.test.mjs`.
 *
 * This suite is SEPARATE from security-scan.test.mjs (which must stay byte-identical to its
 * pre-CYB-2E baseline). It covers, per the CYB-2E DoD:
 *   - v2 envelope validity for a real clean Git candidate (validateSecurityEvidenceV2), and
 *     the on-disk `security-latest.v2.json` validating directly;
 *   - correct per-capability RUN_OUTCOMES mapping (pass / findings / required-capability-
 *     missing / invalid) and the license-check control lane (projectRunOutcomeToControlResult);
 *   - EXIT-NEUTRALITY: the returned exitCode matches pre-CYB-2E v1 behavior across the
 *     representative classes, while the v2 policy-complete verdict may (and does) differ;
 *   - the v1 evidence file staying byte-shape-identical (no v2 field leakage).
 *
 * Fixtures mirror security-scan.test.mjs: fake spawnable "binaries" under a temp BIN_DIR,
 * pointed at via PIPELINE_<TOOL>_PATH + the fixture trust mock; NO real scanner binaries.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { formatV2CoverageLines, runSecurityScan } from "./security-scan.mjs";
import {
  validateSecurityEvidenceV2,
  evaluateCapability,
  FINDING_SEVERITIES,
} from "../lib/security-evidence-evaluator.mjs";

// The real repo control catalog, seeded into every Git fixture so `sourceCapabilityPlan`
// exercises the actual catalog + baseline-assurance sourcing this task committed to.
const REPO_CATALOG = readFileSync(new URL("../../../governance/security-controls/catalog.json", import.meta.url), "utf8");

// ---------------------------------------------------------------------------------------------
// Fixture plumbing (minimal replication of security-scan.test.mjs's helpers).
// ---------------------------------------------------------------------------------------------

const FIXTURE_ROOT = mkdtempSync(join(tmpdir(), "pipeline-security-v2-test-"));
const BIN_DIR = join(FIXTURE_ROOT, "bin");
mkdirSync(BIN_DIR, { recursive: true });
after(() => {
  try { rmSync(FIXTURE_ROOT, { recursive: true, force: true }); } catch { /* best-effort */ }
});

function writeFixtureBinary(name, jsBody) {
  const mjsPath = join(BIN_DIR, `${name}.mjs`);
  writeFileSync(mjsPath, jsBody);
  if (process.platform === "win32") {
    const cmdPath = join(BIN_DIR, `${name}.cmd`);
    writeFileSync(cmdPath, `@echo off\r\nnode "${mjsPath}" %*\r\n`);
    return cmdPath;
  }
  const shPath = join(BIN_DIR, name);
  writeFileSync(shPath, `#!/usr/bin/env node\n${jsBody}`);
  chmodSync(shPath, 0o755);
  return shPath;
}

function fixtureSpawnFn(cmd, args, opts) {
  return spawnSync(cmd, args, { ...opts, shell: process.platform === "win32" && cmd !== process.execPath });
}

function mockAssessFixtureBinary(path) {
  return typeof path === "string" && path.startsWith(BIN_DIR)
    ? { ok: true, path }
    : { ok: false, status: "untrusted_path" };
}

let fixtureCounter = 0;
function makeRootDir(label) {
  return mkdtempSync(join(FIXTURE_ROOT, `${label}-${fixtureCounter++}-`));
}

function git(rootDir, ...args) {
  const r = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", shell: false });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function commitFixture(rootDir) {
  git(rootDir, "init", "-q");
  git(rootDir, "config", "user.name", "V2 Fixture");
  git(rootDir, "config", "user.email", "v2-fixture@example.invalid");
  git(rootDir, "remote", "add", "origin", "https://example.invalid/pipeline/v2-fixture.git");
  git(rootDir, "add", "-A");
  git(rootDir, "commit", "-qm", "v2 fixture");
}

function seedCatalog(rootDir) {
  const dir = join(rootDir, "governance", "security-controls");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "catalog.json"), REPO_CATALOG);
}

function writeLicenseFiles(rootDir) {
  const policiesDir = join(rootDir, "governance", "examples", "policies");
  mkdirSync(policiesDir, { recursive: true });
  writeFileSync(join(policiesDir, "license-allowlist.json"), JSON.stringify({ allow: ["MIT"], deny: [] }));
  writeFileSync(join(rootDir, "third-party-licenses.json"), JSON.stringify({ dependencies: [{ name: "pkgA", version: "1.0.0", license: "MIT" }] }));
}

/** Builds a committed, clean Git fixture with the seeded catalog (+ optional license files). */
function makeGitFixture(label, { license = false, catalog = true, gateMode = null } = {}) {
  const rootDir = makeRootDir(label);
  if (catalog) seedCatalog(rootDir);
  if (gateMode !== null) {
    mkdirSync(join(rootDir, ".claude"), { recursive: true });
    writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), `schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: ${gateMode}\n    type: automated\n`);
    writeFileSync(join(rootDir, ".claude", "pipeline.json"), JSON.stringify({ project: "v2-fixture" }));
  }
  writeFileSync(join(rootDir, "README.md"), "candidate bytes\n");
  // C75 GW-17 (PO tile 2026-12-02): cap.sca applies only to a project with package sources. These fixtures pin a
  // project that needs the SCA scanner, so each carries one tracked lockfile; the expectations stay unchanged.
  writeFileSync(join(rootDir, "package-lock.json"), `${JSON.stringify({ name: "v2-fixture", lockfileVersion: 3, packages: {} })}\n`);
  if (license) writeLicenseFiles(rootDir);
  commitFixture(rootDir);
  return rootDir;
}

// ---------------------------------------------------------------------------------------------
// Fixture "binaries".
// ---------------------------------------------------------------------------------------------

const gitleaksClean = writeFixtureBinary(
  "gitleaks-clean",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
process.exit(0);
`,
);

const gitleaksFindings = writeFixtureBinary(
  "gitleaks-findings",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify([
  { RuleID: "aws-access-key", File: "config/secrets.txt", StartLine: 3, Description: "AWS Access Key detected" },
  { RuleID: "generic-api-key", File: "src/app.js", StartLine: 42, Description: "Generic API Key detected" },
]));
process.exit(0);
`,
);

const osvClean = writeFixtureBinary(
  "osv-clean",
  `if (process.argv.includes("--version")) { process.stdout.write("osv-scanner version: 2.0.3\\n"); process.exit(0); }
process.stdout.write(JSON.stringify({ results: [] }));
process.exit(0);
`,
);

const osvNoPackageSources = writeFixtureBinary(
  "osv-no-package-sources",
  `if (process.argv.includes("--version")) { process.stdout.write("osv-scanner version: 2.0.3\\n"); process.exit(0); }
process.stderr.write("No package sources found");
process.exit(128);
`,
);

const semgrepClean = writeFixtureBinary(
  "semgrep-clean",
  `process.stdout.write(JSON.stringify({ version: "1.172.0", results: [] }));
process.exit(0);
`,
);

const semgrepNoVersion = writeFixtureBinary(
  "semgrep-no-version",
  `process.stdout.write(JSON.stringify({ results: [] }));
process.exit(0);
`,
);

const semgrepCrash = writeFixtureBinary(
  "semgrep-crash",
  `process.stdout.write("<<<not-json>>>");
process.exit(2);
`,
);

const CLEAN_ENV = { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvClean, PIPELINE_SEMGREP_PATH: semgrepClean };

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

test("v2 envelope is valid for a real clean Git candidate and captures all three capabilities", async () => {
  const rootDir = makeGitFixture("v2-valid", { license: true });
  const { exitCode, evidence, evidenceV2, verdictV2 } = await runSecurityScan({
    rootDir, env: CLEAN_ENV, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary,
  });

  assert.equal(exitCode, 0, "all-pass clean candidate -> v1 exit 0");
  assert.ok(evidenceV2, "v2 envelope emitted for a Git candidate");
  assert.equal(validateSecurityEvidenceV2(evidenceV2).valid, true, JSON.stringify(validateSecurityEvidenceV2(evidenceV2).errors));

  // The on-disk envelope file validates DIRECTLY (it is the pure envelope, not a wrapper).
  const onDisk = JSON.parse(readFileSync(join(rootDir, "evidence", "security-latest.v2.json"), "utf8"));
  assert.equal(validateSecurityEvidenceV2(onDisk).valid, true);
  assert.deepEqual(onDisk, evidenceV2);

  // C29e (ADR-0103): trivy contributes cap.iac; the fixture has no infrastructure file, so it is SKIPPED and not required.
  assert.deepEqual(evidenceV2.capabilities.map((c) => c.capabilityId), ["cap.secrets", "cap.sca", "cap.sast", "cap.iac"]);
  assert.deepEqual(evidenceV2.capabilities.map((c) => c.status), ["PASS", "PASS", "PASS", "SKIPPED"]);
  assert.equal(evidenceV2.input.commit, evidence.candidate.commit);
  assert.equal(evidenceV2.input.tree, evidence.candidate.tree);
  assert.equal(evidenceV2.policy.configurationSha256, evidence.policy.configurationSha256);
  assert.ok(typeof evidenceV2.environment.platform === "string" && evidenceV2.environment.platform.length > 0);

  // Verdict sidecar records the reporting-only aggregate + is written to disk.
  const verdictOnDisk = JSON.parse(readFileSync(join(rootDir, "evidence", "security-latest.v2.verdict.json"), "utf8"));
  assert.deepEqual(verdictOnDisk, verdictV2);
  // C72 W2-SEC (C46, PO decision 2026-11-29): the v2 verdict is the exit authority now; the findings-only v1 decision stays visible as v1ExitCode.
  assert.equal(verdictV2.exitAuthority, "v2-security-verdict");
  assert.equal(verdictV2.v1ExitCode, 0);
  assert.equal(verdictV2.exitCode, 0);
  assert.equal(verdictV2.plan.source, "repo-catalog");
  assert.deepEqual(verdictV2.plan.required, ["cap.sast", "cap.sca", "cap.secrets"]);
  assert.equal(verdictV2.verdict.blocking, false, "all required capabilities pass -> non-blocking verdict");
});

test("package-source-free repositories make SCA not-applicable without exempting missing tooling", async () => {
  const rootDir = makeGitFixture("v2-no-package-sources", { license: true });
  const { evidenceV2, verdictV2 } = await runSecurityScan({
    rootDir,
    env: {
      PIPELINE_GITLEAKS_PATH: gitleaksClean,
      PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources,
      PIPELINE_SEMGREP_PATH: semgrepClean,
    },
    spawnFn: fixtureSpawnFn,
    timeoutMs: 5000,
    assessTrustedExecutablePath: mockAssessFixtureBinary,
  });

  assert.deepEqual(verdictV2.plan.required, ["cap.sast", "cap.secrets"]);
  assert.equal(verdictV2.capabilityOutcomes["cap.sca"], "not-applicable");
  assert.equal(verdictV2.verdict.blocking, false);
  assert.equal(evidenceV2.capabilities.find((record) => record.capabilityId === "cap.sca")?.status, "SKIPPED");
});

test("EXIT AUTHORITY: the exit code across representative classes (C72 W2-SEC: the v2 verdict decides, so all-skipped with required capabilities now stops)", async () => {
  // The v1 rules still decide the finding and error classes (blocking finding (high) / any ERROR -> 2, mode "blocking" default). Since C72 W2-SEC (C46, PO
  // decision 2026-11-29) the v2 verdict is the exit authority, so "all-skipped" (v1: SKIPPED never blocks, exit 0) is exit 2: its required capabilities are missing.
  const cases = [
    { name: "all-pass", env: CLEAN_ENV, license: true, expectedExit: 0, useMock: true },
    { name: "all-skipped", env: {}, license: false, expectedExit: 2, useMock: false },
    { name: "blocking-finding", env: { PIPELINE_GITLEAKS_PATH: gitleaksFindings }, license: false, expectedExit: 2, useMock: true },
    { name: "error", env: { PIPELINE_SEMGREP_PATH: semgrepCrash }, license: false, expectedExit: 2, useMock: true },
  ];

  const table = [];
  for (const c of cases) {
    const rootDir = makeGitFixture(`v2-exit-${c.name}`, { license: c.license });
    const opts = { rootDir, env: c.env, spawnFn: fixtureSpawnFn, timeoutMs: 5000 };
    if (c.useMock) opts.assessTrustedExecutablePath = mockAssessFixtureBinary;
    const { exitCode, evidence, verdictV2 } = await runSecurityScan(opts);
    assert.equal(exitCode, c.expectedExit, `${c.name}: returned exitCode`);
    assert.equal(evidence.exitCode, c.expectedExit, `${c.name}: v1 evidence.exitCode`);
    assert.equal(evidence.schema, "pipeline.security-evidence.v1");
    table.push({ class: c.name, v1Exit: exitCode, v2Blocking: verdictV2 ? verdictV2.verdict.blocking : null });
  }

  // Machine-checkable exit-neutrality table (also surfaced in the report).
  assert.deepEqual(table, [
    { class: "all-pass", v1Exit: 0, v2Blocking: false },
    { class: "all-skipped", v1Exit: 2, v2Blocking: true },      // required caps missing: the v2 verdict decides the exit
    { class: "blocking-finding", v1Exit: 2, v2Blocking: true },
    { class: "error", v1Exit: 2, v2Blocking: true },
  ]);
});

test("EXIT AUTHORITY: all-skipped is v1 exit 0 while the v2 policy-complete verdict blocks, and the verdict decides (C72 W2-SEC, C46)", async () => {
  const rootDir = makeGitFixture("v2-divergence");
  const { exitCode, verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assert.equal(verdictV2.v1ExitCode, 0, "v1 rules alone: SKIPPED never blocks");
  assert.equal(exitCode, 2, "the v2 verdict is the exit authority");
  assert.equal(verdictV2.verdict.blocking, true, "v2: required capabilities missing -> blocking");
  assert.deepEqual(
    Object.values(verdictV2.capabilityOutcomes).sort(),
    ["not-applicable", "required-capability-missing", "required-capability-missing", "required-capability-missing"],
  );
  assert.equal(verdictV2.verdict.offendingCapabilities.length, 3);
});

test("per-capability RUN_OUTCOMES mapping: pass, findings, required-capability-missing", async () => {
  const passRoot = makeGitFixture("v2-map-pass", { license: true });
  const passRes = await runSecurityScan({ rootDir: passRoot, env: CLEAN_ENV, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assert.deepEqual(passRes.verdictV2.capabilityOutcomes, { "cap.secrets": "pass", "cap.sca": "pass", "cap.sast": "pass", "cap.iac": "not-applicable" });

  const findRoot = makeGitFixture("v2-map-findings");
  const findRes = await runSecurityScan({ rootDir: findRoot, env: { PIPELINE_GITLEAKS_PATH: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assert.equal(findRes.verdictV2.capabilityOutcomes["cap.secrets"], "findings");
  assert.equal(findRes.verdictV2.capabilityOutcomes["cap.sca"], "required-capability-missing", "osv-scanner skipped + required");
  assert.equal(findRes.verdictV2.capabilityOutcomes["cap.sast"], "required-capability-missing", "semgrep skipped + required");

  // The v2 capability record carries the mapped, validator-passing findings.
  const secretsRec = findRes.evidenceV2.capabilities.find((c) => c.capabilityId === "cap.secrets");
  assert.equal(secretsRec.status, "FINDINGS");
  assert.equal(secretsRec.findings.length, 2);
  assert.equal(secretsRec.findings.every((f) => f.severity === "high" && FINDING_SEVERITIES.includes(f.severity)), true);
});

test("license-check control lane: PASS -> met, and its run-outcome mirrors the sanctioned evaluator", async () => {
  const rootDir = makeGitFixture("v2-license-pass", { license: true });
  const { verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });

  const lc = verdictV2.controls.find((c) => c.tool === "license-check");
  assert.ok(lc, "license-check recorded in the control lane, not the capability array");
  assert.equal(lc.capabilityId, null, "license-check is kind:control, capabilityId null");
  assert.equal(lc.required, false, "no catalog control binds license-check (controlRef null)");
  assert.equal(lc.runOutcome, "pass");
  assert.equal(lc.controlResult, "met");

  // Fidelity: the same status classified via the sanctioned per-capability evaluator agrees.
  const synthetic = { capabilities: [{ id: "cap.probe", tool: "license-check", status: lc.status, classification: lc.classification, findings: [], raw: null, reason: lc.reason }] };
  const evalOutcome = evaluateCapability(synthetic, "cap.probe", { required: [], optional: ["cap.probe"] }).outcome;
  assert.equal(lc.runOutcome, evalOutcome, "control-lane run-outcome equals evaluateCapability for the same status/required");

  // No cap.* capability record was ever minted for license-check.
  const { evidenceV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assert.equal(evidenceV2.capabilities.some((c) => c.tool.name === "license-check"), false);
});

test("license-check control lane: SKIPPED (no declared file) -> not-applicable", async () => {
  const rootDir = makeGitFixture("v2-license-skip"); // no license files committed
  const { verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  const lc = verdictV2.controls.find((c) => c.tool === "license-check");
  assert.equal(lc.runOutcome, "not-applicable");
  assert.equal(lc.controlResult, "not-applicable");
});

test("dirty/uncertain candidate: v1 exit 2 and v2 marks every capability invalid (candidate-binding poisoning)", async () => {
  const rootDir = makeGitFixture("v2-dirty");
  writeFileSync(join(rootDir, "README.md"), "uncommitted change\n"); // dirty the tree after commit
  const { exitCode, evidenceV2, verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });

  assert.equal(exitCode, 2, "v1: a dirty candidate is blocking-class");
  assert.ok(evidenceV2, "v2 still emitted: a dirty candidate still carries a Git identity");
  assert.equal(validateSecurityEvidenceV2(evidenceV2).valid, true);
  assert.deepEqual(Object.values(verdictV2.capabilityOutcomes), ["invalid", "invalid", "invalid", "invalid"]);
  assert.equal(verdictV2.verdict.blocking, true);
});

test("v1 evidence + on-disk security-latest.json stay byte-shape-identical (no v2 field leakage)", async () => {
  const rootDir = makeGitFixture("v2-v1-shape", { license: true });
  const { evidence } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });

  const V1_KEYS = ["schema", "project", "command", "commit", "candidate", "finishedAt", "thresholds", "policy", "execution", "scanners", "findings", "exitCode", "payloadSha256"].sort();
  assert.deepEqual(Object.keys(evidence).sort(), V1_KEYS, "v1 evidence key set is unchanged");
  assert.equal(evidence.schema, "pipeline.security-evidence.v1");

  const raw = readFileSync(join(rootDir, "evidence", "security-latest.json"), "utf8");
  assert.equal(raw.includes("security-evidence.v2"), false, "v1 file carries no v2 schema string");
  assert.deepEqual(JSON.parse(raw), evidence, "on-disk v1 file deep-equals the returned evidence");

  // The v2 artifacts live in SEPARATE files only.
  assert.equal(existsSync(join(rootDir, "evidence", "security-latest.v2.json")), true);
  assert.equal(existsSync(join(rootDir, "evidence", "security-latest.v2.verdict.json")), true);
});

// ---------------------------------------------------------------------------------------------
// C72 W2-SEC (C46; PO decision 2026-11-29; AC-264, PRD and Spec unchanged): the v2 verdict is the exit authority. A required capability that is
// missing stops like a finding and is named with its reason; a not-applicable or passed capability stays green. A project without its own control
// catalogue falls back to the catalogue the plugin ships, so a consumer never reads `catalog-unavailable`.
// ---------------------------------------------------------------------------------------------
const NO_OSV_ENV = { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_SEMGREP_PATH: semgrepClean };
const scanFixture = (rootDir, env) => runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });

test("C46 (a): a consumer project with no package sources and no SCA binary is not green: required-capability-missing stops the scan (exit 2) and is named with the capability and the reason", async () => {
  const rootDir = makeGitFixture("c46-missing-sca", { catalog: false });
  const { exitCode, evidence, verdictV2 } = await scanFixture(rootDir, NO_OSV_ENV);
  assert.equal(verdictV2.plan.source, "plugin-default-catalog", "the consumer falls back to the shipped catalogue, never to catalog-unavailable");
  assert.deepEqual(verdictV2.plan.required, ["cap.sast", "cap.sca", "cap.secrets"]);
  assert.equal(verdictV2.capabilityOutcomes["cap.sca"], "required-capability-missing");
  assert.equal(exitCode, 2, "v2 is the exit authority: a missing required capability blocks like a finding");
  assert.equal(evidence.exitCode, 2, "the written v1 evidence carries the final exit code");
  assert.equal(verdictV2.exitAuthority, "v2-security-verdict");
  assert.equal(verdictV2.v1ExitCode, 0, "the findings-only v1 decision stays visible beside the final one");
  assert.equal(verdictV2.exitCode, 2);
  const missing = verdictV2.coverage.requiredCapabilityMissing;
  assert.equal(missing.length, 1);
  assert.equal(missing[0].capabilityId, "cap.sca");
  assert.equal(missing[0].tool, "osv-scanner");
  assert.match(missing[0].reason, /osv-scanner/u, "the reason says what is missing");
  assert.match(missing[0].why, /required/u);
  assert.match(missing[0].why, /plugin-default-catalog/u, "and why it is required: the plan source");
  assert.deepEqual(verdictV2.coverage.passed, ["cap.sast", "cap.secrets"]);
  assert.deepEqual(verdictV2.coverage.notApplicable, ["cap.iac"]);
});

test("C46 (b): not-applicable and passed stay green under the shipped catalogue: no package sources is an exact completed signal, exit 0", async () => {
  const rootDir = makeGitFixture("c46-not-applicable-sca", { catalog: false });
  const { exitCode, verdictV2 } = await scanFixture(rootDir, { ...NO_OSV_ENV, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources });
  assert.equal(verdictV2.plan.source, "plugin-default-catalog");
  assert.equal(verdictV2.capabilityOutcomes["cap.sca"], "not-applicable");
  assert.equal(exitCode, 0);
  assert.equal(verdictV2.verdict.blocking, false);
  assert.deepEqual(verdictV2.coverage.requiredCapabilityMissing, []);
  assert.deepEqual(verdictV2.coverage.passed, ["cap.sast", "cap.secrets"]);
  assert.deepEqual(verdictV2.coverage.notApplicable, ["cap.iac", "cap.sca"]);
});

test("C46 (c): the gate mode still shapes the stop: warn gives exit 1, a missing required capability under mode off gives exit 0", async () => {
  const warn = await scanFixture(makeGitFixture("c46-warn", { catalog: false, gateMode: "warn" }), NO_OSV_ENV);
  assert.equal(warn.exitCode, 1);
  const off = await scanFixture(makeGitFixture("c46-off", { catalog: false, gateMode: "off" }), NO_OSV_ENV);
  assert.equal(off.exitCode, 0);
});

test("C46 (d): a project's own catalogue still wins over the shipped one; the shipped catalogue is byte-identical to the repository catalogue", async () => {
  const own = await scanFixture(makeGitFixture("c46-own-catalog", { catalog: true }), CLEAN_ENV);
  assert.equal(own.verdictV2.plan.source, "repo-catalog");
  const shipped = readFileSync(new URL("../governance/security-controls/catalog.json", import.meta.url), "utf8");
  assert.equal(shipped, REPO_CATALOG, "plugins/pipeline-core/governance/security-controls/catalog.json must equal governance/security-controls/catalog.json");
});

test("C46 (e): a project catalogue that is present but malformed does not read as green: the plan fault blocks", async () => {
  const rootDir = makeGitFixture("c46-malformed", { catalog: false });
  mkdirSync(join(rootDir, "governance", "security-controls"), { recursive: true });
  writeFileSync(join(rootDir, "governance", "security-controls", "catalog.json"), "{ not json");
  git(rootDir, "add", "-A"); git(rootDir, "commit", "-qm", "malformed catalogue");
  const { exitCode, verdictV2 } = await scanFixture(rootDir, CLEAN_ENV);
  assert.equal(verdictV2.plan.source, "catalog-malformed");
  assert.equal(verdictV2.planFault, true, "the plan could not be built");
  assert.equal(verdictV2.verdict.blocking, false, "the aggregate verdict block stays what the completeness gate recomputes from the plan");
  assert.equal(exitCode, 2, "yet the scan stops: a plan that could not be built is never a green scan");
});

// C72 W3-SEC2 (C46 open gap, same PO decision; AC-264, PRD and Spec unchanged): the v2 verdict is computed from the capability plan even when no
// capability-kind scanner ran, so a scan with every scanner disabled never reads as green while its plan requires secrets, SCA and SAST.
const scannerManifest = (disabled, gateMode = "blocking") => `schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: ${gateMode}\n    type: automated\n\nsecurity:\n  scanners:\n${disabled.map((key) => `    ${key}:\n      enabled: false\n`).join("")}`;
const ALL_SCANNERS = ["gitleaks", "osv-scanner", "semgrep", "license-check", "trivy"];
function makeManifestFixture(label, disabled, { gateMode = "blocking", catalog = false } = {}) {
  const rootDir = makeGitFixture(label, { catalog });
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), scannerManifest(disabled, gateMode));
  writeFileSync(join(rootDir, ".claude", "pipeline.json"), JSON.stringify({ project: "v2-fixture" }));
  git(rootDir, "add", "-A"); git(rootDir, "commit", "-qm", "scanner manifest");
  return rootDir;
}

test("C46 open gap (a): with every scanner disabled the scan exits 2 and names each missing required capability, tool-less, with why it is required", async () => {
  for (const catalog of [false, true]) {
    const rootDir = makeManifestFixture(`c46-all-disabled-${catalog}`, ALL_SCANNERS, { catalog });
    const { exitCode, evidence, evidenceV2, verdictV2 } = await scanFixture(rootDir, CLEAN_ENV);
    assert.equal(evidence.scanners.length, 0, "no scanner was attempted");
    assert.equal(evidenceV2, null, "no capability record exists, so no v2 envelope can be valid");
    assert.ok(verdictV2, "the verdict is still decided from the plan and returned");
    assert.equal(verdictV2.plan.source, catalog ? "repo-catalog" : "plugin-default-catalog");
    assert.deepEqual(verdictV2.plan.required, ["cap.sast", "cap.sca", "cap.secrets"], "restated by W3-CL2 (4a): the catalogue requires SAST too, the manifest-disabled Semgrep no longer drops it; secrets and SCA are required whatever scanner ran");
    assert.equal(verdictV2.v1ExitCode, 0, "the v1 rules alone see nothing wrong");
    assert.equal(exitCode, 2, "the v2 verdict is the exit authority");
    assert.equal(evidence.exitCode, 2, "the written v1 evidence carries the final exit code");
    assert.equal(verdictV2.verdict.blocking, true);
    const missing = verdictV2.coverage.requiredCapabilityMissing;
    assert.deepEqual(missing.map((m) => m.capabilityId), ["cap.sast", "cap.sca", "cap.secrets"]);
    for (const item of missing) {
      assert.equal(item.tool, null, "no scanner ran, so no tool is named");
      assert.match(item.reason, /disabled in the manifest/u);
      assert.match(item.why, /required by the security control catalogue plan/u);
    }
    assert.deepEqual(verdictV2.coverage.passed, []);
  }
});

test("C46 open gap (b): the gate mode shapes the all-disabled stop like any other (warn 1, off 0)", async () => {
  assert.equal((await scanFixture(makeManifestFixture("c46-all-disabled-warn", ALL_SCANNERS, { gateMode: "warn" }), CLEAN_ENV)).exitCode, 1);
  assert.equal((await scanFixture(makeManifestFixture("c46-all-disabled-off", ALL_SCANNERS, { gateMode: "off" }), CLEAN_ENV)).exitCode, 0);
});

test("C46 open gap (c): a required capability whose scanner is disabled is named missing next to the one that passed, and the printed lines name it", async () => {
  const rootDir = makeManifestFixture("c46-only-gitleaks", ["osv-scanner", "semgrep", "license-check", "trivy"]);
  const { exitCode, verdictV2 } = await scanFixture(rootDir, CLEAN_ENV);
  assert.equal(exitCode, 2);
  assert.deepEqual(verdictV2.coverage.passed, ["cap.secrets"]);
  assert.deepEqual(verdictV2.coverage.requiredCapabilityMissing.map((m) => m.capabilityId), ["cap.sast", "cap.sca"], "restated by W3-CL2 (4a): the disabled Semgrep keeps cap.sast in the plan, so it is named missing beside cap.sca");
  const lines = formatV2CoverageLines(verdictV2).join("\n");
  assert.match(lines, /required-capability-missing: cap\.sast, cap\.sca/u, "restated by W3-CL2 (4a): the list names the disabled Semgrep's cap.sast beside cap.sca");
});

// C72 W3-CL2 (security follow-ups 4a, 4b; PO decision 2026-11-29: v2 decides with the catalogue; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged).
// 4a: the required capabilities come from the catalogue controls that apply to the project's inputs, never from which scanners happen to be attempted: a scanner the manifest disables keeps its capability in the plan.
test("W3-CL2 4a: a manifest-disabled Semgrep never drops cap.sast from the plan: it is required and named missing, the others pass", async () => {
  const rootDir = makeManifestFixture("w3cl2-no-semgrep", ["semgrep", "license-check", "trivy"]);
  const { exitCode, verdictV2 } = await scanFixture(rootDir, CLEAN_ENV);
  assert.deepEqual(verdictV2.plan.required, ["cap.sast", "cap.sca", "cap.secrets"], "a disabled scanner keeps its capability in the plan");
  assert.deepEqual(verdictV2.coverage.passed, ["cap.sca", "cap.secrets"]);
  assert.deepEqual(verdictV2.coverage.requiredCapabilityMissing.map((m) => m.capabilityId), ["cap.sast"]);
  assert.equal(verdictV2.coverage.requiredCapabilityMissing[0].tool, null);
  assert.match(verdictV2.coverage.requiredCapabilityMissing[0].reason, /disabled in the manifest/u);
  assert.equal(exitCode, 2, "a required capability nobody ran stops the scan");
});
test("W3-CL2 4a: a disabled Trivy requires cap.iac only when the project has infrastructure files; a project without them stays green", async () => {
  const plain = makeManifestFixture("w3cl2-no-trivy-plain", ["license-check", "trivy"]);
  const green = await scanFixture(plain, CLEAN_ENV);
  assert.equal(green.exitCode, 0, JSON.stringify(green.verdictV2.coverage));
  assert.equal(green.verdictV2.plan.required.includes("cap.iac"), false, "no infrastructure file: cap.iac is not applicable, whatever the manifest says about Trivy");
  const infra = makeManifestFixture("w3cl2-no-trivy-infra", ["license-check", "trivy"]);
  writeFileSync(join(infra, "Dockerfile"), "FROM scratch\n"); git(infra, "add", "-A"); git(infra, "commit", "-qm", "container file");
  const red = await scanFixture(infra, CLEAN_ENV);
  assert.equal(red.exitCode, 2);
  assert.deepEqual(red.verdictV2.coverage.requiredCapabilityMissing.map((m) => m.capabilityId), ["cap.iac"]);
});
// B23: the close asks for the plan BEFORE its irreversible step, without running a scanner.
test("W3-CL2 B23: the capability plan facts name a required capability that cannot run (disabled, untrusted or absent scanner) and are inactive without a blocking security gate", async () => {
  const { securityCapabilityPlanFacts } = await import("./security-scan.mjs");
  const absent = { PIPELINE_GITLEAKS_PATH: join(BIN_DIR, "absent-gitleaks"), PIPELINE_OSV_SCANNER_PATH: join(BIN_DIR, "absent-osv-scanner"), PIPELINE_SEMGREP_PATH: join(BIN_DIR, "absent-semgrep") };
  const facts = securityCapabilityPlanFacts(makeManifestFixture("w3cl2-facts", ["semgrep", "license-check", "trivy"]), { env: absent });
  assert.equal(facts.active, true);
  assert.deepEqual(facts.required, ["cap.sast", "cap.sca", "cap.secrets"]);
  const reasons = Object.fromEntries(facts.missing.map((item) => [item.capabilityId, item.reason]));
  assert.match(reasons["cap.sast"], /semgrep is disabled in the manifest/u, "a disabled scanner is named with that reason");
  assert.match(reasons["cap.secrets"], /gitleaks is not installed/u, "an absent binary cannot run");
  assert.match(reasons["cap.sca"], /osv-scanner is not installed/u);
  assert.equal(securityCapabilityPlanFacts(makeManifestFixture("w3cl2-facts-warn", ["semgrep"], { gateMode: "warn" }), { env: CLEAN_ENV }).active, false, "a warn gate never stops the close for a capability");
  assert.equal(securityCapabilityPlanFacts(makeGitFixture("w3cl2-facts-bare", { catalog: false }), { env: CLEAN_ENV }).active, false, "a project that configures no security gate is not asked");
});
// 4b: a scan that writes no v2 file removes the older ones, so the close never reads a stale v2 verdict as green.
test("W3-CL2 4b: a scan that writes no v2 evidence removes an older security-latest.v2*.json instead of leaving its green verdict behind", async () => {
  const rootDir = makeManifestFixture("w3cl2-stale-v2", ["license-check", "trivy"]);
  const first = await scanFixture(rootDir, CLEAN_ENV);
  assert.equal(first.exitCode, 0);
  for (const name of ["security-latest.v2.json", "security-latest.v2.verdict.json"]) assert.equal(existsSync(join(rootDir, "evidence", name)), true, `${name} written by the green scan`);
  writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), scannerManifest(ALL_SCANNERS)); git(rootDir, "add", "-A"); git(rootDir, "commit", "-qm", "every scanner off");
  const second = await scanFixture(rootDir, CLEAN_ENV);
  assert.equal(second.exitCode, 2);
  assert.equal(second.evidenceV2, null, "no v2 envelope this time");
  for (const name of ["security-latest.v2.json", "security-latest.v2.verdict.json"]) assert.equal(existsSync(join(rootDir, "evidence", name)), false, `${name} of the older scan is gone`);
});

const gitleaksVersioned = writeFixtureBinary(
  "gitleaks-versioned",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "version") {
  process.stdout.write("v8.21.2\\n");
  process.exit(0);
}
writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
process.exit(0);
`,
);

test("C101-E: v1 evidence.scanners and v2 capabilities record semgrep and osv-scanner tool versions (and null when unreported)", async () => {
  const rootDir = makeGitFixture("c101e-versions", { license: true });
  const { evidence, evidenceV2 } = await scanFixture(rootDir, CLEAN_ENV);
  const v1ByTool = Object.fromEntries(evidence.scanners.map((s) => [s.tool, s]));
  const v2ByCap = Object.fromEntries(evidenceV2.capabilities.map((c) => [c.capabilityId, c]));

  assert.equal(v1ByTool["semgrep"].toolVersion, "1.172.0");
  assert.equal(v1ByTool["osv-scanner"].toolVersion, "2.0.3");
  assert.equal(v2ByCap["cap.sast"].tool.version, "1.172.0");
  assert.equal(v2ByCap["cap.sca"].tool.version, "2.0.3");

  const noVerRoot = makeGitFixture("c101e-no-version", { license: true });
  const noVerRes = await scanFixture(noVerRoot, { ...CLEAN_ENV, PIPELINE_SEMGREP_PATH: semgrepNoVersion });
  const noVerSast = noVerRes.evidenceV2.capabilities.find((c) => c.capabilityId === "cap.sast");
  assert.equal(noVerSast.tool.version, null);
});

test("C101-E: gitleaks real-spawn path probes `gitleaks version` and propagates toolVersion into v1 and v2 evidence", { skip: process.platform === "win32" ? "shebang fixture" : false }, async () => {
  const rootDir = makeGitFixture("c101e-gitleaks-version", { license: true });
  const { evidence, evidenceV2 } = await runSecurityScan({
    rootDir,
    env: { PIPELINE_GITLEAKS_PATH: gitleaksVersioned, PIPELINE_OSV_SCANNER_PATH: osvClean, PIPELINE_SEMGREP_PATH: semgrepClean },
    timeoutMs: 10000,
    assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  const glV1 = evidence.scanners.find((s) => s.tool === "gitleaks");
  const glV2 = evidenceV2.capabilities.find((c) => c.capabilityId === "cap.secrets");
  assert.equal(glV1.toolVersion, "8.21.2");
  assert.equal(glV2.tool.version, "8.21.2");
});
