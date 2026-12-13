#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * security-scan.test.mjs -- versioned test suite for the security-scan phase runner
 * (security-scan.mjs) and its four adapters (security-adapters/*.mjs), AP1-P4 "FUNDIN".
 *
 * NO real scanner binaries anywhere in this file (briefing prohibition + this machine's
 * gitleaks/osv-scanner are off the session PATH anyway, semgrep is not installed at all):
 * every gitleaks/osv-scanner/semgrep case uses a small FAKE "binary" -- a plain Node script
 * wrapped so it is directly spawnable cross-platform (see writeFixtureBinary()) -- pointed
 * at via `config.binaryPath` (production-shape: exactly what the runner passes after
 * calling `isInstalled()`) or via `PIPELINE_<TOOL>_PATH`-style env overrides fed straight
 * into `isInstalled(env)` / `run({..., env})`. license-check needs no binary at all (pure
 * Node file reads) -- its cases use plain JSON fixture files instead.
 *
 * Same plain-assertion style + "N/N cases passed." convention as
 * plugins/pipeline-core/hooks/guard-git.test.mjs / scripts/critic-bare.test.mjs.
 *
 * Run:   node plugins/pipeline-core/scripts/security-scan.test.mjs
 * Exit:  0 = all cases pass, 1 = at least one case failed (failure list on stdout).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import * as gitleaksAdapter from "./security-adapters/gitleaks.mjs";
import * as osvScannerAdapter from "./security-adapters/osv-scanner.mjs";
import * as semgrepAdapter from "./security-adapters/semgrep.mjs";
import * as licenseCheckAdapter from "./security-adapters/license-check.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import * as scanModule from "./security-scan.mjs";
import { deriveSummaryVerdict, formatScannerLine, resolveEvidenceRoot, runSecurityScan } from "./security-scan.mjs";
import { cleanupCandidateSnapshot, materializeCandidate, observeCandidate } from "./security-scan-cli-support.mjs";
import { closeSecurityScope, describeCloseSecurityScope, elementsOfCompletedScan, formatSecurityCloseStatus } from "../lib/security-close-status.mjs";
// NVA-SECGATE-1: security-scan.mjs's own gate-mode resolution now delegates to this exact
// shared function -- see the pinning test below.
// NVA-R18-SCANBOOT: also imports checkSecurityCompleteness -- the SAME function guard-push.mjs
// consults for the v2 policy-complete gate -- so the fresh-consumer test below proves the
// actual gate a push goes through, not merely the v1 exit code.
import { resolveSecurityGateMode, checkSecurityCompleteness } from "../lib/security-completeness-gate.mjs";

const SCRIPT = fileURLToPath(new URL("./security-scan.mjs", import.meta.url));
const REPO_ROOT = join(dirname(SCRIPT), "..", "..", "..");
const NOVA_A1_CONTENT_AUTHORITIES = Object.freeze([
  "content-v1:0326c0edc10afd521b56b4823c2d7d78e9cf1e610faa7a59e8d0e0499f50fb7b:specs/sprint-nova-epic/evidence/backlog/2026-07-24-unreachable-evidence-disposition.md:generic-api-key:1:532",
  "content-v1:051427313d0ea2513b6c50b6007f9e92ddfe4d40736dbd94981fff51a81e77ed:specs/sprint-nova-epic/evidence/backlog/event-40-amendment-intent.json:generic-api-key:1:813",
  "content-v1:0e48bbb5bd8fd44e2c276aa1784c2e74a6b817fa7631a4670c31029bd5c8eb2b:backlog/receipts/7ac4c1dd233bdbfbec854f3f818464ebed2850144c42da6816557112af743570.json:generic-api-key:1:172",
  "content-v1:1f117cf053d25b79b275e7b8ffda91cf7311a5669f4ae7e598acf575e9d2f8fc:backlog/receipts/9367a90e2516ec6f621b5710ffabef67cbbf27116f7f46cef8f1f0dd69aebc25.json:generic-api-key:1:172",
  "content-v1:5c5b098ce7643e80379f9e0f37b6541424327d8e47b86b4686eac3dd66cad2ed:backlog/receipts/f33b8d45db38e7b9061dde268405d86123fc90afc24330a626afba2507650281.json:generic-api-key:1:173",
  "content-v1:5cd5fc1f6125775588de4eba79084741c848910bd7e817696e0c4a03ac4c9273:specs/sprint-nova-epic/evidence/backlog/2026-07-24-unreachable-evidence-disposition.md:generic-api-key:1:844",
  "content-v1:611f185b0944c0a7bf589d0831f9aad840b3cad51d88b0336cf0c98493ba88d4:backlog/transitions.ndjson:generic-api-key:74:843",
  "content-v1:6ab2416ed93ecd5569eeb77e98310d8d8fbdb0ad7fc3cf3c1e334dbaa15961f7:specs/sprint-nova-epic/evidence/backlog/event-39-delivery-intent.json:generic-api-key:1:86",
  "content-v1:7115725bc98e11ff55d82bbbb8efd67fd37d6a8f661f8a28019391bb64a071b8:specs/sprint-nova-epic/evidence/backlog/issue-57-bootstrap-intent.json:generic-api-key:1:91",
  "content-v1:72c063a1d9676feca7ddf6bf5c48a646e66174d67a4612284fb87f03fe1a9b38:specs/sprint-nova-epic/evidence/backlog/event-39-amendment-intent.json:generic-api-key:1:830",
  "content-v1:7c7f3f45a621ecc89e1c4581c59bb16cccf89e125de3e86516b64820161cebe4:backlog/receipts/d311a66737ff088e2ae324df5f3525b08cefd4c9f58787d09870d3bd26961363.json:generic-api-key:1:177",
  "content-v1:b7bb6dad6c1bd87273732947cca62e8429d9f4c80557f0dcebd8bc95cfea6a75:specs/sprint-nova-epic/evidence/backlog/issue-57-assign-intent.json:generic-api-key:1:87",
  "content-v1:c876696e50e6161b403250790f19ea0d07c957fb279e721589725cf1cd6db309:backlog/transitions.ndjson:generic-api-key:73:870",
  "content-v1:c8ebaf6daf4957777ff3388a98d41b3564b9822b1dd2a622ef975ac5f6bb96a7:backlog/transitions.ndjson:generic-api-key:73:869",
  "content-v1:d70126230e844c446f92529399917fca3550484aeb0911d3cc1c6a14d9d0d59c:specs/sprint-nova-epic/evidence/backlog/event-40-delivery-intent.json:generic-api-key:1:86",
]);
const OBSOLETE_NO_GIT_FIXTURE_IGNORES = Object.freeze([
  "plugins/pipeline-core/lib/review-economy.test.mjs:generic-api-key:278",
  "plugins/pipeline-core/lib/continuity-state.test.mjs:generic-api-key:628",
  "plugins/pipeline-core/lib/continuity-state.test.mjs:generic-api-key:690",
  "plugins/pipeline-core/lib/continuity-state.test.mjs:generic-api-key:715",
]);

let pass = 0;
const failures = [];
function record(id, ok, detail) {
  if (ok) {
    pass++;
    console.log(`PASS  ${id}`);
  } else {
    failures.push(`${id}: ${detail}`);
    console.log(`FAIL  ${id} -- ${detail}`);
  }
}
function assertEqual(id, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  record(id, ok, ok ? "" : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(id, cond, detail) {
  record(id, Boolean(cond), detail);
}
function assertIncludes(id, haystack, needle) {
  const ok = typeof haystack === "string" && haystack.includes(needle);
  record(id, ok, ok ? "" : `expected string to include "${needle}", got ${JSON.stringify(haystack)}`);
}

assertEqual(
  "evidence root: linked worktree publishes to its shared primary root",
  resolveEvidenceRoot(resolve("/checkout/candidate"), { spawnFn: () => ({ status: 0, stdout: "/checkout/.git\n" }) }),
  resolve("/checkout"),
);
assertEqual(
  "evidence root: unavailable git metadata keeps the scan root",
  resolveEvidenceRoot(resolve("/checkout/candidate"), { spawnFn: () => ({ status: 1, stdout: "" }) }),
  resolve("/checkout/candidate"),
);

// ---------------------------------------------------------------------------------------------
// Fixture plumbing
// ---------------------------------------------------------------------------------------------

const FIXTURE_ROOT = mkdtempSync(join(tmpdir(), "pipeline-security-scan-test-"));
const BIN_DIR = join(FIXTURE_ROOT, "bin");
mkdirSync(BIN_DIR, { recursive: true });

/**
 * Writes a "fake binary" that a spawnFn can execute directly, returning its path.
 * Windows requires `shell: true` to execute a `.cmd`/`.bat` file directly (Node's own
 * CVE-2024-27980 hardening -- empirically confirmed in this environment during design:
 * spawnSync on a `.cmd` target without `shell:true` fails EINVAL) -- `fixtureSpawnFn` below
 * wraps the real spawnSync with `shell: true` ONLY for these test fixtures; every adapter's
 * OWN production default spawnFn never sets shell (a real binary needs no shell, ever).
 * On posix: a directly-executable script with a `#!/usr/bin/env node` shebang + chmod 0o755
 * needs no shell wrapper at all.
 */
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
  // Fixture scripts need a shell on Windows, but the Node preflight must retain
  // the production `shell: false` contract.
  return spawnSync(cmd, args, { ...opts, shell: process.platform === "win32" && cmd !== process.execPath });
}

function permissionDeniedSpawnFn(code) {
  const error = new Error("operation not permitted by execution environment");
  error.code = code;
  return { status: null, stdout: "", stderr: "", error };
}

function epermSpawnFn() {
  return permissionDeniedSpawnFn("EPERM");
}

function eaccesSpawnFn() {
  return permissionDeniedSpawnFn("EACCES");
}

function makeRootDir(label) {
  return mkdtempSync(join(FIXTURE_ROOT, `${label}-`));
}

function git(rootDir, ...args) {
  const result = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function commitFixture(rootDir) {
  git(rootDir, "init", "-q");
  git(rootDir, "config", "user.name", "Security Fixture");
  git(rootDir, "config", "user.email", "security-fixture@example.invalid");
  git(rootDir, "remote", "add", "origin", "https://example.invalid/pipeline/security-fixture.git");
  git(rootDir, "add", "-A");
  git(rootDir, "commit", "-qm", "security fixture");
}

function writeManifest(rootDir, yamlText) {
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), yamlText);
}

function writeLicenseFiles(rootDir, { allowlist, declared, policiesRelPath = "governance/examples/policies" }) {
  const policiesDir = join(rootDir, ...policiesRelPath.split("/"));
  mkdirSync(policiesDir, { recursive: true });
  if (allowlist !== undefined) writeFileSync(join(policiesDir, "license-allowlist.json"), JSON.stringify(allowlist));
  if (declared !== undefined) writeFileSync(join(rootDir, "third-party-licenses.json"), JSON.stringify(declared));
}

/**
 * Test-only trust mock (see security-scan.mjs's injectable `assessTrustedExecutablePath`
 * seam): the real trusted-tool-resolution.mjs (RESERVED, never edited here) enforces a
 * fixed allowlist of real installed-scanner system roots (plus a real `.exe` extension on
 * Windows) that a throwaway fixture binary under BIN_DIR can never satisfy. This mock
 * trusts exactly the fixture binaries this suite itself wrote under BIN_DIR -- nothing
 * else -- so the runner-level tests exercise their real adapter.run() path on every
 * platform without touching the production trust policy.
 */
function mockAssessFixtureBinary(path) {
  return typeof path === "string" && path.startsWith(BIN_DIR)
    ? { ok: true, path }
    : { ok: false, status: "untrusted_path" };
}

// ---------------------------------------------------------------------------------------------
// Gitleaks fixture binaries
// ---------------------------------------------------------------------------------------------

const gitleaksClean = writeFixtureBinary(
  "gitleaks-clean",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const reportPath = args[args.indexOf("--report-path") + 1];
writeFileSync(reportPath, "[]");
process.exit(0);
`,
);

const gitleaksFindings = writeFixtureBinary(
  "gitleaks-findings",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const reportPath = args[args.indexOf("--report-path") + 1];
const fromCodes = (codes) => String.fromCharCode(...codes);
const fixtureValues = [
  fromCodes([102, 105, 120, 116, 117, 114, 101, 45, 97, 99, 99, 101, 115, 115, 45, 107, 101, 121, 45, 48, 49]),
  fromCodes([102, 105, 120, 116, 117, 114, 101, 45, 97, 112, 105, 45, 107, 101, 121, 45, 48, 50]),
];
const report = [
  { RuleID: "aws-access-key", File: "config/secrets.txt", StartLine: 3, StartColumn: 7, Secret: fixtureValues[0], Description: "AWS Access Key detected" },
  { RuleID: "generic-api-key", File: "src/app.js", StartLine: 42, StartColumn: 11, Secret: fixtureValues[1], Description: "Generic API Key detected" },
];
writeFileSync(reportPath, JSON.stringify(report));
process.exit(0);
`,
);

const gitleaksCrash = writeFixtureBinary(
  "gitleaks-crash",
  `process.stderr.write("fatal: internal gitleaks error\\n");
process.exit(1);
`,
);

const gitleaksGarbage = writeFixtureBinary(
  "gitleaks-garbage",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const reportPath = args[args.indexOf("--report-path") + 1];
writeFileSync(reportPath, "not-json-at-all{{{");
process.exit(0);
`,
);

const gitleaksUnexpectedShape = writeFixtureBinary(
  "gitleaks-unexpected-shape",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const reportPath = args[args.indexOf("--report-path") + 1];
writeFileSync(reportPath, JSON.stringify({ findings: [] }));
process.exit(0);
`,
);

const gitleaksMutatesCandidate = writeFixtureBinary(
  "gitleaks-mutates-candidate",
  `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const source = args[args.indexOf("--source") + 1];
const reportPath = args[args.indexOf("--report-path") + 1];
writeFileSync(source + "/scanner-mutation.txt", "scanner must not mutate the candidate\\n");
writeFileSync(reportPath, "[]");
process.exit(0);
`,
);

// ---------------------------------------------------------------------------------------------
// osv-scanner fixture binaries
// ---------------------------------------------------------------------------------------------

const osvClean = writeFixtureBinary(
  "osv-clean",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({ results: [] }));
process.exit(0);
`,
);

const osvFindings = writeFixtureBinary(
  "osv-findings",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
const report = {
  results: [
    {
      source: { path: "package-lock.json" },
      packages: [
        {
          package: { name: "lodash", version: "4.17.15" },
          vulnerabilities: [
            { id: "GHSA-xxxx-critical", summary: "Prototype pollution", database_specific: { severity: "CRITICAL" } },
            { id: "GHSA-yyyy-numeric", summary: "ReDoS", severity: [{ type: "CVSS_V3", score: "7.8" }] },
            { id: "GHSA-zzzz-unknown", summary: "Unclear severity vuln" },
          ],
          groups: [{ ids: ["GHSA-xxxx-critical"] }],
        },
      ],
    },
  ],
};
process.stdout.write(JSON.stringify(report));
process.exit(1);
`,
);

const osvCrash = writeFixtureBinary(
  "osv-crash",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write("totally not json {{{");
process.exit(2);
`,
);

const osvMissingResults = writeFixtureBinary(
  "osv-missing-results",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({ schema: "unexpected" }));
process.exit(0);
`,
);

const osvMalformedPackages = writeFixtureBinary(
  "osv-malformed-packages",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  results: [{ source: { path: "package-lock.json" }, packages: {} }],
}));
process.exit(0);
`,
);

const osvMissingGroups = writeFixtureBinary(
  "osv-missing-groups",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  results: [{
    source: { path: "package-lock.json" },
    packages: [{
      package: { name: "lodash", version: "4.17.15" },
      vulnerabilities: [{ id: "GHSA-xxxx" }],
    }],
  }],
}));
process.exit(1);
`,
);

const osvMalformedVulnerability = writeFixtureBinary(
  "osv-malformed-vulnerability",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stdout.write(JSON.stringify({
  results: [{
    source: { path: "package-lock.json" },
    packages: [{
      package: { name: "lodash", version: "4.17.15" },
      vulnerabilities: [{ id: 7 }],
      groups: [],
    }],
  }],
}));
process.exit(1);
`,
);

const osvNoPackageSources = writeFixtureBinary(
  "osv-no-package-sources",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stderr.write("No package sources found, --help for usage information.\\n");
process.exit(128);
`,
);

const osvExit128Other = writeFixtureBinary(
  "osv-exit-128-other",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 2.0.3\\n");
  process.exit(0);
}
process.stderr.write("fatal: some other unrelated crash\\n");
process.exit(128);
`,
);

const osvV1 = writeFixtureBinary(
  "osv-v1",
  `if (process.argv.includes("--version")) {
  process.stdout.write("osv-scanner version: 1.9.2\\n");
  process.exit(0);
}
process.stderr.write("v1 scan syntax should never run\\n");
process.exit(99);
`,
);

// ---------------------------------------------------------------------------------------------
// semgrep fixture binaries
// ---------------------------------------------------------------------------------------------

const semgrepClean = writeFixtureBinary(
  "semgrep-clean",
  `process.stdout.write(JSON.stringify({ results: [] }));
process.exit(0);
`,
);

const semgrepFindings = writeFixtureBinary(
  "semgrep-findings",
  `const report = {
  results: [
    { check_id: "rules.sql-injection", path: "src/db.js", start: { line: 10 }, extra: { message: "Possible SQL injection", severity: "ERROR" } },
    { check_id: "rules.weak-crypto", path: "src/crypto.js", start: { line: 5 }, extra: { message: "Weak crypto algorithm", severity: "WARNING" } },
    { check_id: "rules.todo-marker", path: "src/todo.js", start: { line: 1 }, extra: { message: "TODO marker found", severity: "INFO" } },
  ],
};
process.stdout.write(JSON.stringify(report));
process.exit(0);
`,
);

const semgrepWarningOnly = writeFixtureBinary(
  "semgrep-warning-only",
  `const report = {
  results: [
    { check_id: "rules.weak-crypto", path: "src/crypto.js", start: { line: 5 }, extra: { message: "Weak crypto algorithm", severity: "WARNING" } },
  ],
};
process.stdout.write(JSON.stringify(report));
process.exit(0);
`,
);

const semgrepCrash = writeFixtureBinary(
  "semgrep-crash",
  `process.stdout.write("<<<not-json>>>");
process.exit(2);
`,
);

const semgrepNonzeroCleanBody = writeFixtureBinary(
  "semgrep-nonzero-clean-body",
  `process.stdout.write(JSON.stringify({ results: [] }));
process.exit(1);
`,
);

const semgrepErrorPayload = writeFixtureBinary(
  "semgrep-error-payload",
  `process.stdout.write(JSON.stringify({ results: [], errors: [{ message: "rule loading failed" }] }));
process.exit(0);
`,
);

const semgrepMissingResults = writeFixtureBinary(
  "semgrep-missing-results",
  `process.stdout.write(JSON.stringify({ version: "1.0" }));
process.exit(0);
`,
);

// ===============================================================================================
// GITLEAKS adapter cases
// ===============================================================================================

{
  const inst = gitleaksAdapter.isInstalled({ PIPELINE_GITLEAKS_PATH: gitleaksClean });
  assertTrue("gitleaks isInstalled: env override to existing fixture", inst.installed === true && inst.path === gitleaksClean, JSON.stringify(inst));
}
{
  const ignoreLines = readFileSync(join(REPO_ROOT, ".gitleaksignore"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  assertEqual(
    "gitleaks ignore: Nova A1 entries are exact, rebase-stable content authorities",
    NOVA_A1_CONTENT_AUTHORITIES.map((entry) => ({
      entry,
      present: ignoreLines.includes(entry),
      count: ignoreLines.filter((line) => line === entry).length,
    })),
    NOVA_A1_CONTENT_AUTHORITIES.map((entry) => ({ entry, present: true, count: 1 })),
  );
  assertEqual(
    "gitleaks ignore: Nova A1 no longer carries commit-bound legacy fingerprints",
    ignoreLines.filter((line) => line.startsWith("9dd9c5b10d16d32cd7c41aba75d495fd25d7cf97:")),
    [],
  );
}
{
  const ignoreLines = readFileSync(join(REPO_ROOT, ".gitleaksignore"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  const reviewEconomy = readFileSync(join(REPO_ROOT, "plugins", "pipeline-core", "lib", "review-economy.test.mjs"), "utf8");
  const continuityState = readFileSync(join(REPO_ROOT, "plugins", "pipeline-core", "lib", "continuity-state.test.mjs"), "utf8");
  assertEqual(
    "gitleaks ignore: stale fixture fingerprints are replaced by content authorities",
    {
      staleEntriesPresent: OBSOLETE_NO_GIT_FIXTURE_IGNORES.filter((entry) => ignoreLines.includes(entry)),
      reviewEconomyAllowCount: (reviewEconomy.match(/idempotencyKey: "decision-key-01", \/\/ gitleaks:allow/g) ?? []).length,
      continuityStateAllowCount: (continuityState.match(/idempotencyKey: "decision-txn-01",.*\/\/ gitleaks:allow/g) ?? []).length,
    },
    { staleEntriesPresent: [], reviewEconomyAllowCount: 0, continuityStateAllowCount: 0 },
  );
}
{
  const inst = gitleaksAdapter.isInstalled({ PIPELINE_GITLEAKS_PATH: join(FIXTURE_ROOT, "does-not-exist.cmd") });
  assertTrue(
    "gitleaks isInstalled: env override to nonexistent path -> not installed",
    inst.installed === false && inst.reason.includes("PIPELINE_GITLEAKS_PATH"),
    JSON.stringify(inst),
  );
}
{
  const inst = gitleaksAdapter.isInstalled({});
  assertTrue("gitleaks isInstalled: no override, empty PATH -> not installed", inst.installed === false, JSON.stringify(inst));
}

{
  const rootDir = makeRootDir("gitleaks-clean-root");
  const invocations = [];
  const result = await gitleaksAdapter.run({
    rootDir,
    config: { binaryPath: gitleaksClean },
    spawnFn: (command, args, options) => {
      invocations.push(args);
      return fixtureSpawnFn(command, args, options);
    },
    timeoutMs: 5000,
  });
  assertEqual("gitleaks run: clean fixture -> PASS, 0 findings", { status: result.status, count: result.findings.length }, { status: "PASS", count: 0 });
  assertTrue("gitleaks run: candidate-tree scan disables Git history", invocations.length === 1 && invocations[0].includes("--no-git"), JSON.stringify(invocations));
}
{
  // Real gitleaks reports absolute filesystem paths when scanning the detached candidate
  // snapshot passed via --source (see gitleaks.mjs normalizeCandidateFindingPath header
  // comment). This fixture reproduces that shape by echoing the absolute --source it was
  // invoked with back into the report, so the case actually exercises the normalization
  // step rather than pinning an argv value that is already covered elsewhere.
  const rootDir = makeRootDir("gitleaks-absolute-path-root");
  mkdirSync(join(rootDir, "config"), { recursive: true });
  writeFileSync(join(rootDir, "config", "secrets.txt"), "aws_key = fixture-access-key-01\n");
  const result = await gitleaksAdapter.run({
    rootDir,
    config: { binaryPath: gitleaksClean },
    spawnFn(cmd, args, opts) {
      const source = args[args.indexOf("--source") + 1];
      const report = [
        { RuleID: "aws-access-key", File: join(source, "config", "secrets.txt"), StartLine: 3, StartColumn: 7, Description: "AWS Access Key detected" },
      ];
      writeFileSync(args[args.indexOf("--report-path") + 1], JSON.stringify(report));
      return { status: 0, stdout: "", stderr: "" };
    },
    timeoutMs: 5000,
  });
  assertEqual(
    "gitleaks run: candidate-tree scan keeps repository-relative fingerprints",
    result.findings.map((finding) => finding.path),
    ["config/secrets.txt"],
  );
}
{
  const rootDir = makeRootDir("gitleaks-candidate-tree-root");
  let invocation;
  const result = await gitleaksAdapter.run({
    rootDir,
    config: { binaryPath: gitleaksClean },
    timeoutMs: 5000,
    spawnFn(cmd, args, opts) {
      invocation = { cmd, args, opts };
      writeFileSync(args[args.indexOf("--report-path") + 1], "[]");
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  // VFX2-SECURITY, 2026-08-26: this test file lives at
  // `plugins/pipeline-core/scripts/security-scan.test.mjs`, ONE directory shallower than the
  // adapter under test (`plugins/pipeline-core/scripts/security-adapters/gitleaks.mjs`), so
  // matching the adapter's now-corrected `GITLEAKS_CONFIG_PATH` (four `..` from the adapter's own
  // directory) needs three `..` from here, not two -- two only reaches `plugins/.gitleaks.toml`,
  // which does not exist (see gitleaks.mjs's own comment on the relocation this corrects for).
  const gitleaksConfigPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".gitleaks.toml");
  assertEqual("gitleaks run: candidate tree uses its verified physical root", invocation.args, [
    "detect", "--source", rootDir, "--no-git", "--config", gitleaksConfigPath, "--report-format", "json",
    "--report-path", invocation.args[invocation.args.indexOf("--report-path") + 1], "--no-banner", "--exit-code", "0",
  ]);
  assertEqual("gitleaks run: candidate tree source resolves from candidate cwd", invocation.opts.cwd, rootDir);
  assertEqual("gitleaks run: candidate tree no-git invocation remains shell-free", invocation.opts.shell, false);
  assertEqual("gitleaks run: candidate tree no-git fixture -> PASS", result.status, "PASS");
}
{
  const rootDir = makeRootDir("gitleaks-findings-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: findings fixture -> FINDINGS status", result.status, "FINDINGS");
  assertEqual("gitleaks run: findings normalized shape", result.findings, [
    { tool: "gitleaks", severity: "high", rule: "aws-access-key", path: "config/secrets.txt", line: 3, msg: "AWS Access Key detected" },
    { tool: "gitleaks", severity: "high", rule: "generic-api-key", path: "src/app.js", line: 42, msg: "Generic API Key detected" },
  ]);
}
{
  const rootDir = makeRootDir("gitleaks-content-authority-root");
  const authority = gitleaksAdapter.gitleaksContentAuthorityLine({
    RuleID: "aws-access-key",
    File: "config/secrets.txt",
    StartLine: 3,
    StartColumn: 7,
    Secret: "fixture-access-key-01",
  });
  writeFileSync(join(rootDir, ".gitleaksignore"), `# exact audited fixture value\n${authority}\n`);
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual(
    "gitleaks run: exact content authority ignores only one matching historical fixture",
    { status: result.status, findings: result.findings.map((finding) => finding.path), ignored: result.ignored.findingCount },
    { status: "FINDINGS", findings: ["src/app.js"], ignored: 1 },
  );
  assertTrue(
    "gitleaks run: exact content authority binds the physical ignore bytes",
    typeof result.ignored.authoritySha256 === "string" && result.ignored.authoritySha256.length === 64,
    JSON.stringify(result.ignored),
  );
}
{
  const rootDir = makeRootDir("gitleaks-content-drift-root");
  const staleAuthority = gitleaksAdapter.gitleaksContentAuthorityLine({
    RuleID: "aws-access-key",
    File: "config/secrets.txt",
    StartLine: 3,
    StartColumn: 7,
    Secret: "different-value-must-not-match",
  });
  writeFileSync(join(rootDir, ".gitleaksignore"), `${staleAuthority}\n`);
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual(
    "gitleaks run: secret-value drift at an otherwise identical path/rule/line remains blocking",
    { status: result.status, count: result.findings.length, ignored: result.ignored.findingCount },
    { status: "FINDINGS", count: 2, ignored: 0 },
  );
}
{
  const rootDir = makeRootDir("gitleaks-content-authority-malformed-root");
  writeFileSync(join(rootDir, ".gitleaksignore"), "content-v1:not-a-digest:src/app.js:generic-api-key:42:11\n");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual(
    "gitleaks run: malformed content authority fails closed before scanner execution",
    { status: result.status, classification: result.classification, findings: result.findings.length },
    { status: "ERROR", classification: "ignore_authority", findings: 0 },
  );
}
{
  const rootDir = makeRootDir("gitleaks-content-authority-nonregular-root");
  mkdirSync(join(rootDir, ".gitleaksignore"));
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual(
    "gitleaks run: non-regular content authority fails closed",
    { status: result.status, classification: result.classification },
    { status: "ERROR", classification: "ignore_authority" },
  );
}
{
  const rootDir = makeRootDir("gitleaks-crash-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksCrash }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: crash (nonzero exit) -> ERROR", result.status, "ERROR");
  assertIncludes("gitleaks run: crash reason mentions exit code", result.reason, "exited 1");
}
{
  const rootDir = makeRootDir("gitleaks-garbage-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksGarbage }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: garbage report JSON -> ERROR", result.status, "ERROR");
  assertIncludes("gitleaks run: garbage reason mentions unparseable", result.reason, "unparseable");
}
{
  const rootDir = makeRootDir("gitleaks-unexpected-shape-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksUnexpectedShape }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: valid JSON object report -> scanner_error", { status: result.status, classification: result.classification, count: result.findings.length }, { status: "ERROR", classification: "scanner_error", count: 0 });
}
{
  const rootDir = makeRootDir("gitleaks-notinstalled-root");
  const result = await gitleaksAdapter.run({ rootDir, config: {}, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: not installed -> SKIPPED", result.status, "SKIPPED");
  assertEqual("gitleaks run: not installed -> binary_missing classification", result.classification, "binary_missing");
  assertTrue("gitleaks run: SKIPPED carries a reason", typeof result.reason === "string" && result.reason.length > 0, result.reason);
}
{
  const rootDir = makeRootDir("gitleaks-eperm-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksClean }, spawnFn: epermSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: EPERM -> execution_environment (not missing/finding)", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}
{
  const rootDir = makeRootDir("gitleaks-eacces-root");
  const result = await gitleaksAdapter.run({ rootDir, config: { binaryPath: gitleaksClean }, spawnFn: eaccesSpawnFn, timeoutMs: 5000 });
  assertEqual("gitleaks run: EACCES -> execution_environment (not missing/finding)", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}

// ===============================================================================================
// OSV-SCANNER adapter cases
// ===============================================================================================

{
  const inst = osvScannerAdapter.isInstalled({});
  assertTrue("osv-scanner isInstalled: not installed (no override, empty PATH)", inst.installed === false, JSON.stringify(inst));
}
{
  const rootDir = makeRootDir("osv-clean-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvClean }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: clean fixture -> PASS", { status: result.status, count: result.findings.length }, { status: "PASS", count: 0 });
}
{
  const rootDir = makeRootDir("osv-findings-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: exit-code-1-with-findings is a valid run -> FINDINGS (not ERROR)", result.status, "FINDINGS");
  assertEqual(
    "osv-scanner run: severity mapping (db_specific CRITICAL / numeric CVSS 7.8 / fallback)",
    result.findings.map((f) => f.severity),
    ["critical", "high", "high"],
  );
  assertEqual(
    "osv-scanner run: rule ids preserved",
    result.findings.map((f) => f.rule),
    ["GHSA-xxxx-critical", "GHSA-yyyy-numeric", "GHSA-zzzz-unknown"],
  );
}
{
  const rootDir = makeRootDir("osv-crash-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvCrash }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: garbage output + exit code 2 -> ERROR", result.status, "ERROR");
}
{
  const rootDir = makeRootDir("osv-missing-results-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvMissingResults }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: valid JSON without top-level results[] -> scanner_error", { status: result.status, classification: result.classification }, { status: "ERROR", classification: "scanner_error" });
}
{
  const rootDir = makeRootDir("osv-malformed-packages-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvMalformedPackages }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: v2 result with packages object (not array) -> scanner_error", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "scanner_error", findings: 0 });
  assertIncludes("osv-scanner run: malformed packages failure names results[0].packages", result.reason, "results[0].packages");
}
{
  const rootDir = makeRootDir("osv-missing-groups-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvMissingGroups }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: v2 package without groups[] -> scanner_error", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "scanner_error", findings: 0 });
  assertIncludes("osv-scanner run: missing groups failure names results[0].packages[0].groups", result.reason, "results[0].packages[0].groups");
}
{
  const rootDir = makeRootDir("osv-malformed-vulnerability-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvMalformedVulnerability }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: v2 vulnerability with non-string id -> scanner_error", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "scanner_error", findings: 0 });
  assertIncludes("osv-scanner run: malformed vulnerability failure names id", result.reason, "id");
}
{
  // F2 fix: exit 128 + "No package sources found" -- project has nothing to scan, honest
  // SKIPPED, not a blocking ERROR (specs/2026-07-07-ap1-tuning/e2e-demo.md Finding F2).
  const rootDir = makeRootDir("osv-no-package-sources-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvNoPackageSources }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: exit 128 + 'No package sources found' -> SKIPPED (F2 fix)", result.status, "SKIPPED");
  assertIncludes("osv-scanner run: SKIPPED reason mentions no package sources", result.reason, "no package sources");
}
{
  // Any OTHER exit 128 stays ERROR (fail-closed unchanged) -- only the exact "No package
  // sources found" text triggers the SKIPPED special case.
  const rootDir = makeRootDir("osv-exit-128-other-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvExit128Other }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: exit 128 with DIFFERENT output -> still ERROR (fail-closed)", result.status, "ERROR");
  assertIncludes("osv-scanner run: exit-128-other reason mentions exit code", result.reason, "exited 128");
}
{
  const rootDir = makeRootDir("osv-v1-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvV1 }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: major v1 -> incompatible_major before scan", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "incompatible_major", findings: 0 });
  assertIncludes("osv-scanner run: incompatible major names v2 requirement", result.reason, "v2");
}
{
  const rootDir = makeRootDir("osv-eperm-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvClean }, spawnFn: epermSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: EPERM version probe -> execution_environment", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}
{
  const rootDir = makeRootDir("osv-eacces-root");
  const result = await osvScannerAdapter.run({ rootDir, config: { binaryPath: osvClean }, spawnFn: eaccesSpawnFn, timeoutMs: 5000 });
  assertEqual("osv-scanner run: EACCES version probe -> execution_environment", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}

// ===============================================================================================
// SEMGREP adapter cases
// ===============================================================================================

{
  const inst = semgrepAdapter.isInstalled({});
  assertTrue("semgrep isInstalled: not installed (no override, empty PATH)", inst.installed === false, JSON.stringify(inst));
}
{
  const rootDir = makeRootDir("semgrep-clean-root");
  let observedChild;
  const result = await semgrepAdapter.run({
    rootDir, config: { binaryPath: semgrepClean }, timeoutMs: 5000,
    env: { SEMGREP_ENABLE_VERSION_CHECK: "1", SEMGREP_SEND_METRICS: "on" },
    spawnFn(command, args, options) {
      observedChild = { command, args, options };
      return fixtureSpawnFn(command, args, options);
    },
  });
  assertEqual("semgrep run: clean fixture -> PASS", { status: result.status, count: result.findings.length }, { status: "PASS", count: 0 });
  assertEqual("semgrep run: caller cannot enable version checks or metrics",
    { versionCheck: observedChild.options.env.SEMGREP_ENABLE_VERSION_CHECK, metrics: observedChild.options.env.SEMGREP_SEND_METRICS },
    { versionCheck: "0", metrics: "off" });
  assertEqual("semgrep run: offline environment controls preserve executable, argv and deadline",
    { command: observedChild.command, args: observedChild.args, cwd: observedChild.options.cwd, timeout: observedChild.options.timeout, shell: observedChild.options.shell },
    { command: semgrepClean, args: ["scan", "--json", "--timeout", "45", "--timeout-threshold", "0", "--config", "auto", rootDir], cwd: rootDir, timeout: 5000, shell: false });
}
{
  const rootDir = makeRootDir("semgrep-findings-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepFindings }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: findings fixture -> FINDINGS", result.status, "FINDINGS");
  assertEqual(
    "semgrep run: severity mapping ERROR/WARNING/INFO -> high/medium/info",
    result.findings.map((f) => f.severity),
    ["high", "medium", "info"],
  );
}
{
  const rootDir = makeRootDir("semgrep-crash-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepCrash }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: garbage output -> ERROR", result.status, "ERROR");
}
{
  const rootDir = makeRootDir("semgrep-nonzero-clean-body-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepNonzeroCleanBody }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: nonzero exit with clean-looking results[] -> scanner_error", { status: result.status, classification: result.classification }, { status: "ERROR", classification: "scanner_error" });
}
{
  const rootDir = makeRootDir("semgrep-error-payload-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepErrorPayload }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: JSON error payload with empty results[] -> scanner_error", { status: result.status, classification: result.classification }, { status: "ERROR", classification: "scanner_error" });
}
{
  const rootDir = makeRootDir("semgrep-missing-results-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepMissingResults }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: valid JSON without results[] -> scanner_error", { status: result.status, classification: result.classification }, { status: "ERROR", classification: "scanner_error" });
}
{
  const rootDir = makeRootDir("semgrep-eperm-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepClean }, spawnFn: epermSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: EPERM -> execution_environment (not missing/finding)", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}
{
  const rootDir = makeRootDir("semgrep-eacces-root");
  const result = await semgrepAdapter.run({ rootDir, config: { binaryPath: semgrepClean }, spawnFn: eaccesSpawnFn, timeoutMs: 5000 });
  assertEqual("semgrep run: EACCES -> execution_environment (not missing/finding)", { status: result.status, classification: result.classification, findings: result.findings.length }, { status: "ERROR", classification: "execution_environment", findings: 0 });
}

// ===============================================================================================
// LICENSE-CHECK adapter cases
// ===============================================================================================

{
  const inst = licenseCheckAdapter.isInstalled({});
  assertTrue("license-check isInstalled: always true (no binary)", inst.installed === true, JSON.stringify(inst));
}
{
  const rootDir = makeRootDir("license-allowed-root");
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"], deny: ["GPL-3.0"] },
    declared: { dependencies: [{ name: "pkgA", version: "1.0.0", license: "MIT" }] },
  });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: all-allowed -> PASS", { status: result.status, count: result.findings.length }, { status: "PASS", count: 0 });
}
{
  const rootDir = makeRootDir("license-violation-root");
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"], deny: ["GPL-3.0"] },
    declared: {
      dependencies: [
        { name: "pkgA", version: "1.0.0", license: "MIT" },
        { name: "pkgB", version: "2.0.0", license: "GPL-3.0" },
        { name: "pkgC", version: "3.0.0", license: "BSD-3-Clause" },
      ],
    },
  });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: allowlist violation -> FINDINGS (denied + not-allowed)", { status: result.status, count: result.findings.length }, { status: "FINDINGS", count: 2 });
  assertIncludes("license-check run: denied-license finding message", result.findings[0].msg, "explicitly denied");
  assertIncludes("license-check run: not-in-allowlist finding message", result.findings[1].msg, "not in the allowlist");
  assertTrue("license-check run: findings severity fixed high", result.findings.every((f) => f.severity === "high"), JSON.stringify(result.findings));
}
{
  const rootDir = makeRootDir("license-missing-declared-root");
  writeLicenseFiles(rootDir, { allowlist: { allow: ["MIT"], deny: [] } });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: missing declared file -> SKIPPED", result.status, "SKIPPED");
  // NVA-MICRO-1 (sub-item A): an absent declared third-party-licenses.json means "this project
  // declares no dependencies to check" -- a clean, completed skip, same defect class as the
  // absent-allowlist case below (NVA-BL-32). It must NOT surface as a scanner failure.
  assertEqual(
    "license-check run: missing declared file -> classification success (not configured, not a scanner error)",
    { classification: result.classification, findingCount: result.findings.length },
    { classification: "success", findingCount: 0 },
  );
  assertIncludes("license-check run: missing declared file reason names the missing file", result.reason, "no declared third-party-licenses.json found");
  assertEqual("C21F license-check: the reason names the file below the root, never the host path", result.reason, "no declared third-party-licenses.json found: third-party-licenses.json");
}
{
  const rootDir = makeRootDir("license-missing-allowlist-root");
  writeLicenseFiles(rootDir, { declared: { dependencies: [] } });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: missing allowlist file -> SKIPPED", result.status, "SKIPPED");
  // NVA-BL-32: an absent allowlist means "this project configures no license policy" -- a clean,
  // completed skip. It must NOT surface as a scanner failure, and it must stay finding-free.
  assertEqual(
    "license-check run: missing allowlist file -> classification success (not configured, not a scanner error)",
    { classification: result.classification, findingCount: result.findings.length },
    { classification: "success", findingCount: 0 },
  );
  assertIncludes("license-check run: missing allowlist reason reads as not-configured", result.reason, "not configured");
}
{
  const rootDir = makeRootDir("license-malformed-root");
  mkdirSync(join(rootDir, "governance", "examples", "policies"), { recursive: true });
  writeFileSync(join(rootDir, "governance", "examples", "policies", "license-allowlist.json"), "{not-valid-json");
  writeFileSync(join(rootDir, "third-party-licenses.json"), JSON.stringify({ dependencies: [] }));
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: malformed allowlist JSON -> ERROR", result.status, "ERROR");
}
{
  const rootDir = makeRootDir("license-invalid-allowlist-root");
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"] },
    declared: { dependencies: [] },
  });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: valid JSON allowlist without deny[] -> scanner_error", { status: result.status, classification: result.classification, count: result.findings.length }, { status: "ERROR", classification: "scanner_error", count: 0 });
}
{
  const rootDir = makeRootDir("license-invalid-declaration-root");
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"], deny: [] },
    declared: {},
  });
  const result = await licenseCheckAdapter.run({
    rootDir,
    config: {
      allowlistPath: join(rootDir, "governance", "examples", "policies", "license-allowlist.json"),
      declaredPath: join(rootDir, "third-party-licenses.json"),
    },
  });
  assertEqual("license-check run: valid JSON declaration without dependencies[] -> scanner_error", { status: result.status, classification: result.classification, count: result.findings.length }, { status: "ERROR", classification: "scanner_error", count: 0 });
}

// ===============================================================================================
// RUNNER (security-scan.mjs / runSecurityScan) aggregation cases
// ===============================================================================================

{
  // manifest absent -> defaults applied (all 4 scanners attempted, all SKIPPED here since
  // neither fixture binaries nor governance/license files exist in this bare rootDir).
  const rootDir = makeRootDir("runner-manifest-absent-root");
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: manifest absent -> exit 0 (nothing installed/configured, nothing blocking)", exitCode, 0);
  assertEqual(
    "runner: manifest absent -> all 5 scanners attempted (defaults enabled) and SKIPPED",
    evidence.scanners.map((s) => [s.tool, s.status]),
    [
      ["gitleaks", "SKIPPED"],
      ["osv-scanner", "SKIPPED"],
      ["semgrep", "SKIPPED"],
      ["license-check", "SKIPPED"],
      ["trivy", "SKIPPED"],
    ],
  );
  assertEqual("runner: manifest absent -> default thresholds", evidence.thresholds, { block_on: ["critical", "high"] });
  assertEqual("runner: manifest absent -> binary-backed SKIPPED entries classify binary_missing", evidence.scanners.slice(0, 3).map((s) => s.classification), ["binary_missing", "binary_missing", "binary_missing"]);
  // NVA-BL-32 REGRESSION (the load-bearing one): this bare rootDir has NO `governance/` directory
  // at all -- exactly the shape of a freshly seeded consumer project. The measured defect was the
  // RENDERED runner entry `license-check: SKIPPED [scanner_error]`, produced by `scannerEntry`'s
  // default for a SKIPPED result carrying no classification -- so asserting on the adapter's return
  // value alone would not have caught it. Assert the entry the runner actually emits.
  assertEqual(
    "runner: manifest absent (no governance/ dir, fresh-consumer shape) -> license-check entry is a clean skip, not scanner_error",
    (() => {
      const entry = evidence.scanners.find((s) => s.tool === "license-check");
      return { status: entry?.status, classification: entry?.classification, findingCount: entry?.findingCount };
    })(),
    { status: "SKIPPED", classification: "success", findingCount: 0 },
  );
  assertEqual("runner: manifest absent -> child-process preflight succeeds", evidence.execution.childProcessPreflight, { status: "PASS", classification: "success" });
  const evidenceFile = join(rootDir, "evidence", "security-latest.json");
  assertTrue("runner: evidence file written (manifest-absent path)", existsSync(evidenceFile), evidenceFile);
  const onDisk = JSON.parse(readFileSync(evidenceFile, "utf8"));
  assertEqual("runner: evidence file content matches returned evidence", onDisk, evidence);
}

{
  // Mixed statuses + full schema shape assertion.
  const rootDir = makeRootDir("runner-mixed-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: true
    semgrep:
      enabled: true
    license-check:
      enabled: true
  thresholds:
    block_on:
      - critical
      - high

governance:
  policies_path: governance/examples/policies
`,
  );
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"], deny: [] },
    declared: { dependencies: [{ name: "pkgA", version: "1.0.0", license: "MIT" }] },
  });
  const env = {
    PIPELINE_GITLEAKS_PATH: gitleaksFindings,
    PIPELINE_OSV_SCANNER_PATH: osvClean,
    PIPELINE_SEMGREP_PATH: semgrepCrash,
  };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });

  assertEqual(
    "runner: mixed statuses -> [FINDINGS, PASS, ERROR, PASS]",
    evidence.scanners.map((s) => [s.tool, s.status]),
    [
      ["gitleaks", "FINDINGS"],
      ["osv-scanner", "PASS"],
      ["semgrep", "ERROR"],
      ["license-check", "PASS"],
      ["trivy", "SKIPPED"],
    ],
  );
  assertEqual("runner: mixed statuses -> exit 2 (ERROR + high findings, mode blocking)", exitCode, 2);
  assertEqual("runner: mixed statuses -> findings array carries the 2 gitleaks findings", evidence.findings.length, 2);
  assertTrue(
    "runner: evidence full schema field set",
    ["schema", "project", "command", "commit", "candidate", "finishedAt", "thresholds", "execution", "scanners", "findings", "exitCode"].every((k) =>
      Object.prototype.hasOwnProperty.call(evidence, k),
    ),
    JSON.stringify(Object.keys(evidence)),
  );
  assertEqual("runner: evidence.schema", evidence.schema, "pipeline.security-evidence.v1");
  assertEqual("runner: non-Git fixture records unavailable candidate binding", evidence.candidate, {
    status: "unavailable", commit: null, tree: null, inputSha256: null,
    repositorySha256: null, inventory: null, reason: "git-identity-unavailable",
    snapshot: { method: null, verifiedBeforeAfter: false },
  });
  assertEqual("runner: evidence.command", evidence.command, "node plugins/pipeline-core/scripts/security-scan.mjs");
  assertTrue("runner: evidence.commit is a non-empty string", typeof evidence.commit === "string" && evidence.commit.length > 0, evidence.commit);
  assertTrue("runner: evidence.project is a non-empty string", typeof evidence.project === "string" && evidence.project.length > 0, evidence.project);
  assertTrue(
    "runner: evidence file written on a blocking-exit path",
    existsSync(join(rootDir, "evidence", "security-latest.json")),
    "evidence/security-latest.json missing",
  );
}

{
  const rootDir = makeRootDir("runner-gitleaks-content-authority-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false
`,
  );
  const authority = gitleaksAdapter.gitleaksContentAuthorityLine({
    RuleID: "aws-access-key",
    File: "config/secrets.txt",
    StartLine: 3,
    StartColumn: 7,
    Secret: "fixture-access-key-01",
  });
  writeFileSync(join(rootDir, ".gitleaksignore"), `${authority}\n`);
  const { evidence, exitCode } = await runSecurityScan({
    rootDir,
    env: { PIPELINE_GITLEAKS_PATH: gitleaksFindings },
    spawnFn: fixtureSpawnFn,
    timeoutMs: 5000,
    assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual(
    "runner: exact Gitleaks content authority is visible without hiding an unmatched secret",
    {
      exitCode,
      findings: evidence.findings.map((finding) => finding.path),
      ignored: evidence.scanners[0].ignored.findingCount,
      policy: evidence.scanners[0].ignored.policy,
    },
    {
      exitCode: 2,
      findings: ["src/app.js"],
      ignored: 1,
      policy: "pipeline.gitleaks-content-fingerprint.v1",
    },
  );
  assertEqual(
    "runner: security policy binds the exact Gitleaks ignore authority bytes",
    evidence.policy.inputs.gitleaksIgnoreSha256,
    createHash("sha256").update(readFileSync(join(rootDir, ".gitleaksignore"))).digest("hex"),
  );
}

{
  const rootDir = makeRootDir("runner-neutral-policy-binding-root");
  const neutralManifest = `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: true
    trivy:
      enabled: false

governance:
  policies_path: governance/neutral-policies
`;
  const legacyManifest = `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false

governance:
  policies_path: governance/legacy-policies
`;
  const neutralAllowlist = JSON.stringify({ allow: ["MIT"], deny: [] });
  const legacyAllowlist = JSON.stringify({ allow: [], deny: ["MIT"] });
  const declaredLicenses = JSON.stringify({ dependencies: [{ name: "pkgA", version: "1.0.0", license: "MIT" }] });
  mkdirSync(join(rootDir, "project"), { recursive: true });
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  mkdirSync(join(rootDir, "governance", "neutral-policies"), { recursive: true });
  mkdirSync(join(rootDir, "governance", "legacy-policies"), { recursive: true });
  writeFileSync(join(rootDir, "project", "pipeline.yaml"), neutralManifest);
  writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), legacyManifest);
  writeFileSync(join(rootDir, "governance", "neutral-policies", "license-allowlist.json"), neutralAllowlist);
  writeFileSync(join(rootDir, "governance", "legacy-policies", "license-allowlist.json"), legacyAllowlist);
  writeFileSync(join(rootDir, "third-party-licenses.json"), declaredLicenses);

  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  assertEqual("runner: neutral authority selects its enabled license policy without legacy fallback", {
    exitCode,
    scanners: evidence.scanners.map((scanner) => [scanner.tool, scanner.status]),
  }, { exitCode: 0, scanners: [["license-check", "PASS"]] });
  assertEqual("runner: neutral authority evidence binds exact non-null manifest and license-policy digests", {
    manifestSha256: evidence.policy?.inputs?.manifestSha256,
    declaredLicensesSha256: evidence.policy?.inputs?.declaredLicensesSha256,
    licenseAllowlistSha256: evidence.policy?.inputs?.licenseAllowlistSha256,
  }, {
    manifestSha256: digest(neutralManifest),
    declaredLicensesSha256: digest(declaredLicenses),
    licenseAllowlistSha256: digest(neutralAllowlist),
  });
  assertTrue("runner: neutral policy evidence does not bind legacy or mixed authority bytes",
    evidence.policy.inputs.manifestSha256 !== digest(legacyManifest)
      && evidence.policy.inputs.licenseAllowlistSha256 !== digest(legacyAllowlist),
    JSON.stringify(evidence.policy));
}

{
  const rootDir = makeRootDir("runner-mixed-authority-root");
  mkdirSync(join(rootDir, "project"), { recursive: true });
  mkdirSync(join(rootDir, ".claude"), { recursive: true });
  writeFileSync(join(rootDir, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(rootDir, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(rootDir, ".claude", "pipeline-state.json"), "{\"schema\":\"pipeline.state.v0\"}\n");
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: mixed authority is fail-closed instead of falling back to legacy", {
    exitCode,
    authority: evidence.execution.projectAuthority,
    scanners: evidence.scanners.map((scanner) => [scanner.status, scanner.classification]),
  }, {
    exitCode: 2,
    authority: { status: "mixed", source: null },
    scanners: [
      ["ERROR", "project_authority"],
      ["ERROR", "project_authority"],
      ["ERROR", "project_authority"],
      ["ERROR", "project_authority"],
      ["ERROR", "project_authority"],
    ],
  });
  assertEqual("runner: mixed authority evidence binds no legacy manifest", {
    authoritySource: evidence.policy.inputs.authoritySource,
    manifestPath: evidence.policy.inputs.manifestPath,
    manifestSha256: evidence.policy.inputs.manifestSha256,
  }, { authoritySource: null, manifestPath: null, manifestSha256: null });
}

{
  const rootDir = makeRootDir("runner-child-preflight-eperm-root");
  const env = {
    PIPELINE_GITLEAKS_PATH: gitleaksClean,
    PIPELINE_OSV_SCANNER_PATH: osvClean,
    PIPELINE_SEMGREP_PATH: semgrepClean,
  };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: epermSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: child preflight EPERM is execution_environment", evidence.execution.childProcessPreflight.classification, "execution_environment");
  assertEqual(
    "runner: child preflight EPERM preempts all binary scanners without missing/finding classification",
    evidence.scanners.slice(0, 3).map((s) => [s.tool, s.status, s.classification, s.findingCount]),
    [
      ["gitleaks", "ERROR", "execution_environment", 0],
      ["osv-scanner", "ERROR", "execution_environment", 0],
      ["semgrep", "ERROR", "execution_environment", 0],
    ],
  );
  assertEqual("runner: child preflight EPERM is fail-closed", exitCode, 2);
}

{
  const rootDir = makeRootDir("runner-child-preflight-eacces-root");
  const env = {
    PIPELINE_GITLEAKS_PATH: gitleaksClean,
    PIPELINE_OSV_SCANNER_PATH: osvClean,
    PIPELINE_SEMGREP_PATH: semgrepClean,
  };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: eaccesSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: child preflight EACCES is execution_environment", evidence.execution.childProcessPreflight.classification, "execution_environment");
  assertEqual("runner: child preflight EACCES preempts binary scanners", evidence.scanners.slice(0, 3).map((s) => s.classification), ["execution_environment", "execution_environment", "execution_environment"]);
  assertEqual("runner: child preflight EACCES is fail-closed", exitCode, 2);
}

{
  // Threshold filtering: a medium finding must not block when block_on = [critical, high].
  const rootDir = makeRootDir("runner-threshold-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
    trivy:
      enabled: false
  thresholds:
    block_on:
      - critical
      - high
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepWarningOnly };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual("runner: threshold filtering -> only semgrep ran", evidence.scanners.map((s) => s.tool), ["semgrep"]);
  assertEqual("runner: threshold filtering -> semgrep FINDINGS (1 medium)", evidence.scanners[0].status, "FINDINGS");
  assertEqual("runner: threshold filtering -> medium below block_on -> exit 0 (no block)", exitCode, 0);
}

{
  // mode "warn" -> exit 1 instead of 2, for an otherwise-blocking finding.
  const rootDir = makeRootDir("runner-warn-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: warn
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepFindings };
  const { exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual("runner: mode warn -> exit 1 (not 2) for a blocking-class finding", exitCode, 1);
}

{
  // mode "off" keeps its configured exit 0 even when execution fails; the summary still names
  // the failed scan as incomplete rather than projecting that policy choice to CLEAN.
  const rootDir = makeRootDir("runner-off-summary-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: off
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepCrash };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual("runner: mode off retains exit 0 for execution failure", exitCode, 0);
  assertEqual("runner: mode off summary reports failed execution as incomplete", deriveSummaryVerdict({ ...evidence, exitCode }), "INCOMPLETE");
}

{
  // ERROR forces blocking-class even with zero findings.
  const rootDir = makeRootDir("runner-error-zero-findings-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepCrash };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual("runner: ERROR + zero findings -> findings array empty", evidence.findings.length, 0);
  assertEqual("runner: ERROR + zero findings -> still blocking-class -> exit 2", exitCode, 2);
}

{
  // NVA-SECGATE-1: a manifest that omits `gates.security` entirely (the exact "compiled
  // manifest never got the key" shape that produced the reported disagreement) must still
  // resolve to the shared "blocking" default -- an ERROR-status scanner (blocking-class
  // regardless of thresholds) proves it end-to-end via the observable exit code, and the
  // direct `resolveSecurityGateMode` call pins that security-scan.mjs's own resolution and
  // security-completeness-gate.mjs's shared default agree on the SAME manifest shape (a test
  // that would fail if either side drifted independently again).
  const rootDir = makeRootDir("runner-absent-gate-key-root");
  const manifestYaml = `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
`;
  writeManifest(rootDir, manifestYaml);
  const env = { PIPELINE_SEMGREP_PATH: semgrepCrash };
  const { exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual("runner: absent gates.security key -> ERROR still blocking-class -> exit 2 (mode resolved to \"blocking\")", exitCode, 2);
  assertEqual(
    "resolveSecurityGateMode: absent gates.security key on a manifest object shaped like the fixture above also resolves to \"blocking\"",
    resolveSecurityGateMode({ schema: "pipeline.manifest.v0", security: { scanners: {} } }),
    "blocking",
  );
}

{
  // Disabled scanners are omitted from scanners[] entirely (never silently "PASS").
  const rootDir = makeRootDir("runner-disabled-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false
    trivy:
      enabled: false
`,
  );
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: all scanners disabled -> empty scanners[] and findings[]", { scanners: evidence.scanners.length, findings: evidence.findings.length }, { scanners: 0, findings: 0 });
  assertEqual("runner: all scanners disabled -> exit 0", exitCode, 0);
}

// ===============================================================================================
// N3 -- semgrep.rules_dir containment guard (Critic follow-up finding, CYB-2I-1R3)
// ===============================================================================================

{
  // A manifest-supplied (candidate-controlled, potentially untrusted) rules_dir that resolves
  // outside rootDir must be caught and fail closed -- never passed through to the adapter, never
  // silently dropped. `PIPELINE_SEMGREP_PATH` deliberately points at the CRASH fixture (which
  // would itself produce a "scanner_error"-classified ERROR with a totally different reason text
  // if it were ever actually invoked) so a passing assertion on classification/reason here also
  // proves the adapter was never called at all.
  const rootDir = makeRootDir("runner-rulesdir-escape-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
      rules_dir: "../../etc"
    license-check:
      enabled: false
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepCrash };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual(
    "runner: semgrep rules_dir escaping rootDir -> ERROR/manifest_config_invalid, adapter never invoked (N3)",
    { status: evidence.scanners[0].status, classification: evidence.scanners[0].classification, findings: evidence.scanners[0].findingCount },
    { status: "ERROR", classification: "manifest_config_invalid", findings: 0 },
  );
  assertIncludes("runner: rules_dir escape reason names the offending manifest value", evidence.scanners[0].reason, "rules_dir");
  assertIncludes("runner: rules_dir escape reason states it resolves outside rootDir", evidence.scanners[0].reason, "outside rootDir");
  assertEqual("runner: rules_dir escape forces blocking-class -> exit 2", exitCode, 2);
}

{
  // An ordinary, in-tree rules_dir value is unaffected by the N3 containment guard: the adapter
  // still runs normally and produces its real result (here, the clean fixture's PASS).
  const rootDir = makeRootDir("runner-rulesdir-intree-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
      rules_dir: "tooling/semgrep-rules"
    license-check:
      enabled: false
`,
  );
  const env = { PIPELINE_SEMGREP_PATH: semgrepClean };
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual(
    "runner: ordinary in-tree semgrep rules_dir is unaffected by the N3 containment guard -> PASS",
    { status: evidence.scanners[0].status, findings: evidence.scanners[0].findingCount },
    { status: "PASS", findings: 0 },
  );
  assertEqual("runner: in-tree rules_dir -> exit 0 (clean)", exitCode, 0);
}

{
  // Exact-candidate evidence is produced only from a detached materialization,
  // never from the caller's attached worktree.
  const rootDir = makeRootDir("runner-exact-candidate-clean-root");
  // C72 W2-SEC (C46): the v2 verdict is the exit authority and the three required capabilities (secrets, SCA, SAST) come from the catalogue the plugin ships, so a clean
  // candidate exits 0 only when its scanners ran: the three are enabled here with clean fixture binaries (osv: the completed "no package sources" signal).
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    license-check:
      enabled: false
`,
  );
  writeLicenseFiles(rootDir, {
    allowlist: { allow: ["MIT"], deny: [] },
    declared: { dependencies: [{ name: "fixture", license: "MIT" }] },
  });
  writeFileSync(join(rootDir, ".claude", "pipeline.json"), JSON.stringify({ project: "security-fixture" }));
  writeFileSync(join(rootDir, "governed.txt"), "committed candidate bytes\\n");
  commitFixture(rootDir);
  const { evidence, exitCode } = await runSecurityScan({
    rootDir, env: { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources, PIPELINE_SEMGREP_PATH: semgrepClean },
    spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual("runner: clean Git candidate is scanned from a verified detached worktree", {
    exitCode, status: evidence.candidate.status, method: evidence.candidate.snapshot.method,
    verified: evidence.candidate.snapshot.verifiedBeforeAfter,
  }, { exitCode: 0, status: "clean", method: "git-detached-worktree.v1", verified: true });
  assertTrue("runner: detached snapshot policy digests are bound before snapshot cleanup",
    [evidence.policy.inputs.manifestSha256, evidence.policy.inputs.declaredLicensesSha256,
      evidence.policy.inputs.licenseAllowlistSha256].every((digest) => /^[0-9a-f]{64}$/u.test(digest)),
    JSON.stringify(evidence.policy.inputs));
  assertEqual("runner: detached snapshot project identity is bound before snapshot cleanup",
    evidence.project, "security-fixture");
  assertTrue("runner: exact candidate omits private worktree path", !JSON.stringify(evidence).includes(rootDir), JSON.stringify(evidence));
}

{
  // An uncommitted local fix must not supply a clean verdict for the vulnerable
  // committed subject: no adapter receives the mutable root at all.
  const rootDir = makeRootDir("runner-exact-candidate-dirty-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false
`,
  );
  writeFileSync(join(rootDir, "governed.txt"), "vulnerable committed bytes\\n");
  commitFixture(rootDir);
  writeFileSync(join(rootDir, "governed.txt"), "uncommitted apparent fix\\n");
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: dirty Git candidate is rejected before a mutable scan", {
    exitCode, status: evidence.candidate.status, verified: evidence.candidate.snapshot.verifiedBeforeAfter,
  }, { exitCode: 2, status: "dirty", verified: false });
}

{
  // A scanner-side mutation of the detached tree invalidates the result even
  // though the attached HEAD and its tree remain unchanged.
  const rootDir = makeRootDir("runner-exact-candidate-mutation-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false
`,
  );
  writeFileSync(join(rootDir, "governed.txt"), "candidate bytes\\n");
  commitFixture(rootDir);
  const { evidence, exitCode } = await runSecurityScan({
    rootDir,
    env: { PIPELINE_GITLEAKS_PATH: gitleaksMutatesCandidate }, spawnFn: fixtureSpawnFn,
    timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual("runner: scanner mutation invalidates an otherwise clean candidate", {
    exitCode, status: evidence.candidate.status, verified: evidence.candidate.snapshot.verifiedBeforeAfter,
  }, { exitCode: 2, status: "clean", verified: false });
}

if (process.platform !== "win32") {
  // POSIX-only: resolveTrustedSystemExecutable's HOME/.local/bin fallback is a POSIX
  // behavior with no Windows equivalent (win32 resolution instead requires a fixed
  // system-root allowlist + a real .exe, per trusted-tool-resolution.mjs, RESERVED).
  // Creating a file symlink here also requires elevated privilege / Developer Mode on
  // Windows, which this suite must not assume -- so this case is win32-gated rather
  // than faked.
  const rootDir = makeRootDir("runner-standard-user-bin-root");
  const fakeHome = makeRootDir("runner-standard-user-bin-home");
  const localBin = join(fakeHome, ".local", "bin");
  mkdirSync(localBin, { recursive: true });
  symlinkSync(semgrepClean, join(localBin, "semgrep"));
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: false
    semgrep:
      enabled: true
    license-check:
      enabled: false
    trivy:
      enabled: false
`,
  );
  const { evidence, exitCode } = await runSecurityScan({ rootDir, env: { HOME: fakeHome, PATH: `${dirname(process.execPath)}:/usr/bin:/bin` }, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("runner: standard user-local Semgrep is discovered outside arbitrary PATH", evidence.scanners.map((entry) => [entry.tool, entry.status]), [["semgrep", "PASS"]]);
  assertEqual("runner: standard user-local Semgrep keeps a clean scan non-blocking", exitCode, 0);
}

// ===============================================================================================
// NVA-R18-SCANBOOT -- fresh-consumer gate satisfiability + reportStatus five-way distinction
// (backlog: scanner-bootstrap-is-not-self-sufficient-for-a-fresh-project)
// ===============================================================================================

{
  // The DoD this proves: a genuinely bare fresh consumer -- no governance/ directory at all
  // (so no governance/security-controls/catalog.json, no hand-authored scanner config, no
  // gate-strength override) -- can turn gates.security ON and pass BOTH the v1 exit-code gate
  // AND the v2 policy-complete completeness gate guard-push.mjs actually consults
  // (checkSecurityCompleteness, ../lib/security-completeness-gate.mjs). The backlog item's own
  // "BLOCKING (3 offending required capabilities)" measurement was taken against THIS
  // repository's own catalog.json, which activates mod.cli-lib because one of its controls
  // needs cap.sast -- a capability this four-scanner suite provides -- via
  // sourceCapabilityPlan()'s module-activation heuristic (security-scan.mjs). A fresh consumer
  // ships no catalog.json at all, so sourceCapabilityPlan() degrades to an EMPTY
  // required-capability plan (source: "catalog-unavailable") and the v2 verdict can never be
  // blocking -- proven here end to end rather than merely asserted.
  const rootDir = makeRootDir("fresh-consumer-no-catalog-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated
`,
  );
  // C75 GW-17: cap.sca is required only where the project carries package sources, so this consumer carries one (the case is about the plan's source and the three required capabilities).
  writeFileSync(join(rootDir, "package-lock.json"), "{}\n");
  commitFixture(rootDir);
  const { evidence, exitCode, evidenceV2, verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  // C72 W2-SEC (C46, PO decision 2026-11-29): a consumer without its own catalogue uses the catalogue the plugin ships and the v2 verdict is the exit authority, so a
  // fresh consumer WITHOUT any scanner now stops (it used to read an empty `catalog-unavailable` plan and exit 0). A scanner that is missing is still SKIPPED, never ERROR (v1 exit 0).
  assertEqual("fresh consumer (no catalog): the v1 rules alone read missing scanners as SKIPPED, never ERROR (v1 exit 0)", verdictV2?.v1ExitCode, 0);
  assertEqual("fresh consumer (no catalog): the v2 verdict decides: required capabilities are missing -> exit 2", exitCode, 2);
  assertTrue("fresh consumer (no catalog): v2 envelope emitted", Boolean(evidenceV2), "no v2 envelope");
  assertEqual("fresh consumer (no catalog): v2 plan comes from the plugin-shipped catalogue, never catalog-unavailable", [verdictV2?.plan?.source, verdictV2?.plan?.required], ["plugin-default-catalog", ["cap.sast", "cap.sca", "cap.secrets"]]);
  assertEqual("fresh consumer (no catalog): v2 verdict is blocking", verdictV2?.verdict?.blocking, true);
  assertEqual(
    "fresh consumer (no catalog): every attempted scanner reads tool-unavailable/not-configured/not-applicable, never an unlabeled success",
    evidence.scanners.map((s) => s.reportStatus),
    ["tool-unavailable", "tool-unavailable", "tool-unavailable", "not-configured", "not-applicable"],
  );

  const commit = git(rootDir, "rev-parse", "HEAD");
  const tree = git(rootDir, "rev-parse", "HEAD^{tree}");
  const completenessFailures = checkSecurityCompleteness({ projectDir: rootDir, commit, tree });
  assertEqual(
    "fresh consumer (no catalog): checkSecurityCompleteness (the ACTUAL guard-push v2 gate) names each required capability that did not run",
    completenessFailures.map((line) => /required capability (cap\.[a-z]+) did not reach an accepted state \(outcome=required-capability-missing\)/u.exec(line)?.[1] ?? line).sort(),
    ["cap.sast", "cap.sca", "cap.secrets"],
  );

  // The same fresh consumer with its three scanners present (no package sources is the completed not-applicable signal) is green on BOTH gates.
  const equipped = makeRootDir("fresh-consumer-equipped-root");
  writeManifest(equipped, `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated
`);
  commitFixture(equipped);
  const green = await runSecurityScan({
    rootDir: equipped, env: { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources, PIPELINE_SEMGREP_PATH: semgrepClean },
    spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual("fresh consumer (no catalog, scanners present): exit 0, plan from the shipped catalogue", [green.exitCode, green.verdictV2?.plan?.source], [0, "plugin-default-catalog"]);
  assertEqual(
    "fresh consumer (no catalog, scanners present): checkSecurityCompleteness passes with zero failures",
    checkSecurityCompleteness({ projectDir: equipped, commit: git(equipped, "rev-parse", "HEAD"), tree: git(equipped, "rev-parse", "HEAD^{tree}") }),
    [],
  );
}

// ===============================================================================================
// SEM-T3 -- a partially parsed semgrep run: v2 coverage note + v1 coverage merge
// (PO decision 2026-10-06 "Semgrep": the gate decides on findings plus a visible coverage note;
// partially parsed files must not disappear silently).
//   S1  (RED by design today): the v2 capability record's coverage.unsupportedScope names every
//       partially parsed file as `partial-parsing:<root-relative forward-slash path>`;
//       security-scan.mjs v2Coverage() still hardcodes `unsupportedScope: []`.
//   S3a (green regression pin): the v1 scanner entry carries coverage { status: "degraded",
//       reason: "partial-parsing", files } merged onto its {subject, exclusions} coverage.
//   S3b (the console line): pinned through the exported formatScannerLine seam -- see the
//       "SEM-T3 S3b" assertions below (partial-parsing block, clean block, literal 3-file case).
// No real semgrep: a fake emitting warn-level PartialParsing errors (one file twice, to pin
// "exactly one string per partially parsed file"), no network.
// ===============================================================================================

{
  const semgrepPartialParsing = writeFixtureBinary(
    "semgrep-partial-parsing",
    `const partial = (path) => ({ code: 3, level: "warn", type: ["PartialParsing", []], path, message: "<redacted>" });
process.stdout.write(JSON.stringify({ results: [], errors: [partial("src/alpha.js"), partial("src/beta.js"), partial("src/alpha.js")] }));
process.exit(0);
`,
  );
  const runSemgrepOnly = async (label, binary) => {
    const rootDir = makeRootDir(label);
    writeManifest(
      rootDir,
      `schema: pipeline.manifest.v0

security:
  scanners:
    semgrep:
      enabled: true
    license-check:
      enabled: false
`,
    );
    mkdirSync(join(rootDir, "src"), { recursive: true });
    writeFileSync(join(rootDir, "src", "alpha.js"), "export const alpha = 1;\n");
    writeFileSync(join(rootDir, "src", "beta.js"), "export const beta = 2;\n");
    commitFixture(rootDir);
    // C72 W2-SEC (C46): the v2 verdict is the exit authority; secrets and SCA are required by the shipped catalogue, so the two other scanners run clean here (osv: no package sources).
    return runSecurityScan({
      rootDir, env: { PIPELINE_SEMGREP_PATH: binary, PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources }, spawnFn: fixtureSpawnFn,
      timeoutMs: 30000, assessTrustedExecutablePath: mockAssessFixtureBinary,
    });
  };
  const sastRecord = (evidenceV2) => evidenceV2?.capabilities?.find((c) => c.capabilityId === "cap.sast");

  {
    const { evidence, exitCode, evidenceV2, verdictV2 } = await runSemgrepOnly("semgrep-partial-parsing-root", semgrepPartialParsing);
    const entry = evidence.scanners.find((s) => s.tool === "semgrep");
    const cov = entry?.coverage;

    // S3a -- v1 entry: the completed scan keeps its status and gains the degraded-coverage note.
    assertEqual(
      "SEM-T3 S3a: v1 semgrep entry keeps PASS/success despite warn-level PartialParsing errors",
      { status: entry?.status, classification: entry?.classification, findings: entry?.findingCount },
      { status: "PASS", classification: "success", findings: 0 },
    );
    assertEqual(
      "SEM-T3 S3a: v1 semgrep entry coverage is merged onto {subject, exclusions} and lists each partially parsed file once",
      { subject: cov?.subject, exclusions: cov?.exclusions, status: cov?.status, reason: cov?.reason, files: cov?.files },
      { subject: "candidate-tree", exclusions: [], status: "degraded", reason: "partial-parsing", files: ["src/alpha.js", "src/beta.js"] },
    );
    assertEqual("SEM-T3: partial parsing alone does not block the v1 gate (exit 0)", exitCode, 0);

    // S3b -- the console line shows the degraded-coverage note for the real v1 semgrep entry.
    assertEqual(
      "SEM-T3 S3b: formatScannerLine appends the degraded-coverage note for the real v1 semgrep entry",
      entry ? formatScannerLine(entry) : undefined,
      "semgrep: OK [success] (0 findings) -- coverage: degraded (2 files partially parsed)",
    );
    assertEqual(
      "SEM-T3 S3b: formatScannerLine counts files from coverage.files (literal 3-file entry)",
      formatScannerLine({ tool: "semgrep", status: "PASS", classification: "success", findingCount: 0, coverage: { status: "degraded", reason: "partial-parsing", files: ["a.js", "b.js", "c.js"] } }),
      "semgrep: OK [success] (0 findings) -- coverage: degraded (3 files partially parsed)",
    );

    // S1 -- v2 capability record: every partially parsed file is named in unsupportedScope.
    assertTrue("SEM-T3 S1: v2 envelope carries a cap.sast capability record", Boolean(sastRecord(evidenceV2)), "no cap.sast record in evidenceV2");
    const unsupportedScope = sastRecord(evidenceV2)?.coverage?.unsupportedScope;
    assertEqual(
      "SEM-T3 S1: v2 cap.sast coverage.unsupportedScope holds exactly one partial-parsing:<path> string per partially parsed file",
      Array.isArray(unsupportedScope) ? [...unsupportedScope].sort() : unsupportedScope,
      ["partial-parsing:src/alpha.js", "partial-parsing:src/beta.js"],
    );
    assertTrue(
      "SEM-T3 S1: unsupportedScope strings are root-relative forward-slash (no absolute path, no drive letter, no backslash)",
      Array.isArray(unsupportedScope) && unsupportedScope.length > 0 && unsupportedScope.every((s) => /^partial-parsing:(?!\/)[^\\:]+$/.test(s)),
      `unsupportedScope=${JSON.stringify(unsupportedScope)}`,
    );

    // The v2 verdict still follows findings: no findings -> pass, never not-met, never blocking.
    assertTrue(
      "SEM-T3: v2 cap.sast outcome is not not-met with no findings",
      verdictV2?.capabilityOutcomes?.["cap.sast"] !== "not-met",
      `outcome=${JSON.stringify(verdictV2?.capabilityOutcomes?.["cap.sast"])}`,
    );
    assertEqual("SEM-T3: v2 cap.sast outcome follows findings (pass) despite degraded coverage", verdictV2?.capabilityOutcomes?.["cap.sast"], "pass");
    assertEqual("SEM-T3: v2 verdict is non-blocking with no findings", verdictV2?.verdict?.blocking, false);
  }

  {
    // A clean (fully parsed) run keeps an empty unsupportedScope and no degraded-coverage note.
    const { evidence, evidenceV2 } = await runSemgrepOnly("semgrep-full-coverage-root", semgrepClean);
    assertEqual(
      "SEM-T3: a clean run keeps cap.sast coverage.unsupportedScope equal to []",
      sastRecord(evidenceV2)?.coverage?.unsupportedScope,
      [],
    );
    assertEqual(
      "SEM-T3: a clean run's v1 semgrep entry carries no degraded-coverage status",
      evidence.scanners.find((s) => s.tool === "semgrep")?.coverage?.status,
      undefined,
    );
    assertEqual(
      "SEM-T3 S3b: a clean run's console line carries no coverage suffix",
      formatScannerLine(evidence.scanners.find((s) => s.tool === "semgrep")),
      "semgrep: OK [success] (0 findings)",
    );
  }
}

{
  // reportStatus, three more of the five named states in one run: passed / findings / error,
  // plus license-check's own not-configured shown again for cross-check.
  const rootDir = makeRootDir("report-status-mixed-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: true
    semgrep:
      enabled: true
    license-check:
      enabled: true
`,
  );
  const env = {
    PIPELINE_GITLEAKS_PATH: gitleaksClean,
    PIPELINE_OSV_SCANNER_PATH: osvFindings,
    PIPELINE_SEMGREP_PATH: semgrepCrash,
  };
  const { evidence } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual(
    "reportStatus: passed / findings / error / not-configured are each distinguishable",
    evidence.scanners.map((s) => [s.tool, s.reportStatus]),
    [
      ["gitleaks", "passed"],
      ["osv-scanner", "findings"],
      ["semgrep", "error"],
      ["license-check", "not-configured"],
      ["trivy", "not-applicable"],
    ],
  );
}

{
  // reportStatus: the fifth named state, "not-applicable" -- osv-scanner's own honest "no
  // package sources in this project" signal, a project state rather than a broken tool. Every
  // OTHER scanner is disabled so this is the only entry to read.
  const rootDir = makeRootDir("report-status-not-applicable-root");
  writeManifest(
    rootDir,
    `schema: pipeline.manifest.v0

security:
  scanners:
    gitleaks:
      enabled: false
    osv-scanner:
      enabled: true
    semgrep:
      enabled: false
    license-check:
      enabled: false
    trivy:
      enabled: false
`,
  );
  const env = { PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources };
  const { evidence } = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  assertEqual(
    "reportStatus: osv-scanner with no package sources reads not-applicable, not tool-unavailable",
    evidence.scanners.map((s) => [s.tool, s.reportStatus]),
    [["osv-scanner", "not-applicable"]],
  );
}

// Summary verdicts describe scanner coverage separately from the unchanged policy exit code.
assertEqual(
  "summary: no enabled scanners is not a clean scan",
  deriveSummaryVerdict({ scanners: [], exitCode: 0 }),
  "NO SCANNERS ENABLED",
);
assertEqual(
  "summary: all required scanners missing is incomplete while policy still exits 0",
  deriveSummaryVerdict({
    scanners: [
      { status: "SKIPPED", reportStatus: "tool-unavailable" },
      { status: "SKIPPED", reportStatus: "tool-unavailable" },
      { status: "SKIPPED", reportStatus: "tool-unavailable" },
    ],
    exitCode: 0,
  }),
  "INCOMPLETE",
);
assertEqual(
  "summary: a successful scanner plus a missing tool is partial coverage",
  deriveSummaryVerdict({
    scanners: [
      { status: "PASS", reportStatus: "passed" },
      { status: "SKIPPED", reportStatus: "tool-unavailable" },
    ],
    exitCode: 0,
  }),
  "PARTIAL",
);
assertEqual(
  "summary: not-applicable-only coverage is explicit",
  deriveSummaryVerdict({ scanners: [{ status: "SKIPPED", reportStatus: "not-applicable" }], exitCode: 0 }),
  "NOT APPLICABLE",
);
assertEqual(
  "summary: no configured policy is distinct from not-applicable coverage",
  deriveSummaryVerdict({ scanners: [{ status: "SKIPPED", reportStatus: "not-configured" }], exitCode: 0 }),
  "NOT CONFIGURED",
);
assertEqual(
  "summary: a genuine successful scan remains clean",
  deriveSummaryVerdict({ scanners: [{ status: "PASS", reportStatus: "passed" }], exitCode: 0 }),
  "CLEAN",
);
assertEqual(
  "summary: configured blocking exit remains authoritative",
  deriveSummaryVerdict({ scanners: [{ status: "SKIPPED", reportStatus: "tool-unavailable" }], exitCode: 2 }),
  "BLOCKING",
);

// ===============================================================================================
// CLI smoke test (real child process, bare rootDir -> everything SKIPPED, exit 0)
// ===============================================================================================

{
  const rootDir = makeRootDir("cli-smoke-root");
  const { PIPELINE_GITLEAKS_PATH, PIPELINE_OSV_SCANNER_PATH, PIPELINE_SEMGREP_PATH, ...baseEnv } = process.env;
  // A blank PATH plus an empty fixture HOME keeps this bare-root smoke
  // independent from host-installed system and standard per-user scanners.
  const res = spawnSync(process.execPath, [SCRIPT, "--root", rootDir, "--timeout-ms", "5000"], { encoding: "utf8", env: { ...baseEnv, HOME: rootDir, USERPROFILE: "", APPDATA: "", LOCALAPPDATA: "", PATH: "", Path: "" }, shell: false });
  assertEqual("CLI: bare rootDir -> exit 0", res.status, 0);
  // A blank PATH cannot hide a scanner installed in a standard system location (for example gitleaks in /usr/local/bin), so the
  // verdict is exact for what actually ran: INCOMPLETE when no scanner succeeded, PARTIAL when at least one did. Never CLEAN.
  const anyScannerRan = /^[a-z-]+: OK \[success\]/mu.test(res.stdout);
  assertIncludes("CLI: all scanners skipped does not report a clean scan", res.stdout, anyScannerRan ? "Verdict: PARTIAL (policy exit 0)" : "Verdict: INCOMPLETE (policy exit 0)");
  assertIncludes("CLI: stdout reports evidence path", res.stdout, "Evidence written:");
  assertTrue("CLI: evidence file actually created", existsSync(join(rootDir, "evidence", "security-latest.json")), "no evidence file");
}

// ---- Local-only security subject (C19-D8, AC-108) -------------------------------------------------
{
  const noScannerManifest = `schema: pipeline.manifest.v0

gates:
  security:
    mode: blocking
    type: automated

security:
  scanners:
    license-check:
      enabled: false
`;
  const makeRemoteFixture = (label, remotes) => {
    const rootDir = makeRootDir(label);
    writeManifest(rootDir, noScannerManifest);
    writeFileSync(join(rootDir, "governed.txt"), "committed candidate bytes\n");
    git(rootDir, "init", "-q");
    git(rootDir, "config", "user.name", "Security Fixture");
    git(rootDir, "config", "user.email", "security-fixture@example.invalid");
    for (const name of remotes) git(rootDir, "remote", "add", name, `https://example.invalid/pipeline/${name}.git`);
    git(rootDir, "add", "-A");
    git(rootDir, "commit", "-qm", "security fixture");
    return rootDir;
  };

  const localRoot = makeRemoteFixture("runner-local-only-root", []);
  // C72 W2-SEC (C46): the manifest above disables the three scanners, whose capabilities the shipped catalogue requires, so the v2 verdict (the exit authority) would stop this scan;
  // the clean exit this case pins therefore runs them: its subject is the candidate typing, not the scanners.
  const local = await runSecurityScan({
    rootDir: localRoot, env: { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources, PIPELINE_SEMGREP_PATH: semgrepClean },
    spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual("local-only: zero remotes and no remote name -> clean candidate typed local-only, no repository identity", {
    exitCode: local.exitCode, status: local.evidence.candidate.status, destination: local.evidence.candidate.destination,
    repositorySha256: local.evidence.candidate.repositorySha256, reason: local.evidence.candidate.reason,
    verified: local.evidence.candidate.snapshot.verifiedBeforeAfter,
  }, { exitCode: 0, status: "clean", destination: "local-only", repositorySha256: null, reason: null, verified: true });
  assertTrue("local-only: evidence file is written", existsSync(join(localRoot, "evidence", "security-latest.json")), "no evidence file");

  const remoteRoot = makeRemoteFixture("runner-remote-bound-root", ["origin"]);
  const bound = await runSecurityScan({ rootDir: remoteRoot, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("local-only: a remote-bound candidate carries destination remote and a repository identity", {
    status: bound.evidence.candidate.status, destination: bound.evidence.candidate.destination,
    hasIdentity: /^[0-9a-f]{64}$/u.test(bound.evidence.candidate.repositorySha256 ?? ""),
  }, { status: "clean", destination: "remote", hasIdentity: true });

  const ambiguousRoot = makeRemoteFixture("runner-two-remotes-root", ["origin", "mirror"]);
  const ambiguous = await runSecurityScan({ rootDir: ambiguousRoot, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("local-only: two remotes without a name stays unsupported remote-ambiguous", {
    status: ambiguous.evidence.candidate.status, reason: ambiguous.evidence.candidate.reason,
    destination: ambiguous.evidence.candidate.destination, repositorySha256: ambiguous.evidence.candidate.repositorySha256,
  }, { status: "unsupported", reason: "remote-ambiguous", destination: "remote", repositorySha256: null });
  assertTrue("local-only: the ambiguous refusal names how to get past it", /set-upstream-to=.*--remote <name>/u.test(scanModule.formatScannerLine({ tool: "t", status: "ERROR", classification: "candidate_snapshot", findingCount: 0, reason: "remote-ambiguous" })), "no hint");

  // PO decision 2026-11-10: with several remotes and no name given, the remote the current branch pushes to decides.
  const trackedRoot = makeRemoteFixture("runner-tracked-remote-root", ["origin", "mirror"]);
  git(trackedRoot, "checkout", "-q", "-b", "tracked");
  git(trackedRoot, "config", "branch.tracked.remote", "mirror");
  const tracked = await runSecurityScan({ rootDir: trackedRoot, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  const named = await runSecurityScan({ rootDir: trackedRoot, remoteName: "mirror", env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("local-only: two remotes and a tracked one bind the candidate to the tracked remote", {
    status: tracked.evidence.candidate.status, destination: tracked.evidence.candidate.destination, sameIdentity: tracked.evidence.candidate.repositorySha256 === named.evidence.candidate.repositorySha256,
  }, { status: "clean", destination: "remote", sameIdentity: true });
  git(trackedRoot, "config", "branch.tracked.remote", "nowhere");
  const dangling = await runSecurityScan({ rootDir: trackedRoot, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("local-only: a tracked value that names no remote stays remote-ambiguous", dangling.evidence.candidate.reason, "remote-ambiguous");

  const unknown = await runSecurityScan({ rootDir: localRoot, remoteName: "nowhere", env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("local-only: a given unknown remote name stays unsupported remote-not-configured even with zero remotes", {
    status: unknown.evidence.candidate.status, reason: unknown.evidence.candidate.reason,
    destination: unknown.evidence.candidate.destination,
  }, { status: "unsupported", reason: "remote-not-configured", destination: "remote" });

  const same = scanModule.sameCandidate;
  assertTrue("local-only: sameCandidate is exported", typeof same === "function", String(same));
  if (typeof same === "function") {
    assertEqual("local-only: sameCandidate is false between a local-only and a remote-bound candidate", [
      same({ ...local.evidence.candidate, repositorySha256: null }, { ...local.evidence.candidate, destination: "remote" }),
      same(local.evidence.candidate, bound.evidence.candidate),
    ], [false, false]);
    assertEqual("local-only: sameCandidate holds between two identical local-only candidates", same(local.evidence.candidate, local.evidence.candidate), true);
  }

  {
    // The push gate refuses local-only evidence with one typed line (placed here: guard-push.test.mjs is a protected
    // test path outside this slice's write scope). Fixture mirrors guard-push.test.mjs: enrolled governance, manifest, evidence.
    const dir = makeRootDir("guard-push-local-only-evidence");
    git(dir, "init", "-q", "-b", "main");
    const controller = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
    const plan = controller.planDecision({ rootDir: dir, decision: "enroll", by: "disposable-guard-fixture" });
    controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    git(dir, "config", "user.email", "goldfish@example.invalid");
    git(dir, "config", "user.name", "Goldfish");
    writeFileSync(join(dir, "README.md"), "fixture\n");
    git(dir, "add", "README.md");
    git(dir, "commit", "-qm", "init");
    const head = git(dir, "rev-parse", "HEAD");
    writeManifest(dir, "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: standing-approved\n  security:\n    mode: blocking\n    type: automated\n");
    mkdirSync(join(dir, "evidence"), { recursive: true });
    const payload = {
      schema: "pipeline.security-evidence.v1", exitCode: 0, commit: head,
      candidate: {
        status: "clean", commit: head, tree: git(dir, "rev-parse", "HEAD^{tree}"), inputSha256: "a".repeat(64), repositorySha256: null,
        destination: "local-only", inventory: { entries: 1, symlinkPolicy: "reject", submodulePolicy: "reject" },
        snapshot: { method: "git-detached-worktree.v1", verifiedBeforeAfter: true },
      },
      policy: { configurationSha256: "c".repeat(64), sha256: "d".repeat(64) },
    };
    const canon = (value) => Array.isArray(value) ? `[${value.map(canon).join(",")}]`
      : value && typeof value === "object" ? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canon(value[key])}`).join(",")}}`
        : JSON.stringify(value);
    writeFileSync(join(dir, "evidence", "security-latest.json"), JSON.stringify({ ...payload, payloadSha256: createHash("sha256").update(canon(payload)).digest("hex") }));
    const guard = spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin main:refs/heads/feature-test" } }),
      encoding: "utf8", cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 20000,
    });
    assertEqual("local-only: guard-push blocks the push", guard.status, 2);
    assertIncludes("local-only: guard-push names the typed local-only refusal", guard.stderr, "produced for a local-only repository without a remote and cannot be used for a push");
    assertIncludes("local-only: guard-push tells the operator to configure a remote and rerun the scan", guard.stderr, "configure a remote and rerun security-scan.mjs");
  }

  const cli = spawnSync(process.execPath, [fileURLToPath(new URL("./security-scan.mjs", import.meta.url)), "--root", localRoot], {
    encoding: "utf8", timeout: 60000,
  });
  assertIncludes("local-only: CLI prints the typed destination", cli.stdout, "destination: local-only");
  assertIncludes("local-only: CLI says the evidence cannot be used for a push", cli.stdout, "cannot be used for a push");
}

// AC-108 (closest accepted criterion), CGR-10 (candidate 22): the scan result and the close summary show which rules or rule sets really ran,
// for each scanner, and the v2 plan source says what it is (a project without the Pipeline's own control catalog reads catalog-unavailable BY DESIGN).
{
  const rootDir = makeRootDir("rule-provenance-root");
  writeManifest(rootDir, "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n");
  commitFixture(rootDir);
  const { evidence, verdictV2 } = await runSecurityScan({
    rootDir, spawnFn: fixtureSpawnFn, timeoutMs: 30000, assessTrustedExecutablePath: mockAssessFixtureBinary,
    env: { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvClean, PIPELINE_SEMGREP_PATH: semgrepClean },
  });
  const byTool = (tool) => evidence.scanners.find((s) => s.tool === tool);
  const semgrep = byTool("semgrep")?.ruleSet;
  assertEqual("rule provenance: semgrep names the plugin default rule file it really passed to --config", [semgrep?.source, semgrep?.ref], ["plugin-default", "plugin:security/semgrep/pipeline.yml"]);
  // QG-04 restated in place (C28, AC-108): the file listed two ids; it now also carries the default web/Node pack. The original two stay first and unchanged,
  // and the provenance still lists exactly the ids of the file, in file order. C28e (ADR-0094) appends the per-language pack, language by language and
  // class by class in the order below; Go has no deserialization or XXE rule, and JS/TS keeps its command rule in the web/Node pack above.
  const c28eClasses = ["sql-injection", "command-injection", "insecure-deserialization", "tls-verification-disabled", "xxe", "path-traversal", "ssrf", "weak-crypto"];
  const c28eNotShipped = { go: ["insecure-deserialization", "xxe"], js: ["command-injection"] };
  const c28eIds = ["java", "csharp", "python", "go", "js", "kotlin", "php", "ruby"]
    .flatMap((lang) => c28eClasses.filter((cls) => !(c28eNotShipped[lang] ?? []).includes(cls)).map((cls) => `pipeline-${lang}-${cls}`));
  const allIds = [
    "pipeline-default-hardcoded-private-key", "pipeline-default-dynamic-code-eval",
    "pipeline-default-dom-injection-sink", "pipeline-default-eval-like-call", "pipeline-default-unsafe-url-scheme", "pipeline-default-unvalidated-redirect",
    "pipeline-default-postmessage-no-origin-check", "pipeline-default-prototype-pollution", "pipeline-default-child-process-shell-string",
    "pipeline-default-hardcoded-secret", "pipeline-default-hardcoded-credential-assignment",
    ...c28eIds,
  ];
  // The record keeps the first 50 ids (MAX_RULE_IDS) and counts all of them; the printed line then says "(+N more)".
  assertEqual("rule provenance: semgrep lists the rule ids of that file", [semgrep?.ruleIds, semgrep?.ruleCount], [allIds.slice(0, 50), allIds.length]);
  assertTrue("rule provenance: the printed rule set line names how many ids it left out", scanModule.formatRuleSetLines(evidence.scanners).find((l) => l.startsWith("semgrep: "))?.includes(`(+${allIds.length - 50} more)`), "no (+N more) on the semgrep line");
  assertTrue("rule provenance: semgrep binds the rule file bytes by digest", /^[0-9a-f]{64}$/u.test(semgrep?.sha256 ?? ""), JSON.stringify(semgrep));
  assertEqual("rule provenance: gitleaks names its config and says it extends the built-in default ruleset", [byTool("gitleaks")?.ruleSet?.ref?.endsWith("gitleaks-default.toml") || byTool("gitleaks")?.ruleSet?.ref === ".gitleaks.toml", /built-in default/u.test(byTool("gitleaks")?.ruleSet?.description ?? "")], [true, true]);
  assertEqual("rule provenance: osv-scanner says it uses the advisory database of the detected package sources, not a rule file", byTool("osv-scanner")?.ruleSet?.source, "builtin");
  assertEqual("rule provenance: license-check names the allowlist it used", [byTool("license-check")?.ruleSet?.source, byTool("license-check")?.ruleSet?.ref], ["plugin-default", "plugin:config/security/license-allowlist.default.json"]);
  const lines = scanModule.formatRuleSetLines(evidence.scanners);
  assertTrue("rule provenance: one printed line per scanner, semgrep's with its rule ids", lines.length === 5 && lines.some((l) => l.startsWith("semgrep: ") && l.includes("pipeline-default-hardcoded-private-key")), JSON.stringify(lines));
  assertTrue("rule provenance: a scanner that did not run reads as not run, never with a rule set", scanModule.formatRuleSetLines([{ tool: "semgrep", status: "SKIPPED", classification: "binary_missing" }])[0] === "semgrep: no rules ran (scanner did not execute)", "skipped line");
  // C72 W2-SEC (C46): a project without its own control catalog uses the catalog the plugin ships (it never reads catalog-unavailable), and the verdict is the exit authority.
  assertEqual("rule provenance: the v2 verdict names the plan source and says what it means", [verdictV2?.plan?.source, /plugin ships/u.test(verdictV2?.plan?.sourceNote ?? ""), /exit authority/u.test(verdictV2?.plan?.sourceNote ?? "")], ["plugin-default-catalog", true, true]);
  assertEqual("rule provenance: the v2 rule pack ref agrees with the v1 rule set ref", scanModule.formatRuleSetLines(evidence.scanners).find((l) => l.startsWith("semgrep: ")).includes(semgrep.ref), true);
  const closeLines = formatSecurityCloseStatus(elementsOfCompletedScan(evidence.scanners));
  assertTrue("rule provenance: the close summary lines carry the rule set of each scanner that ran", closeLines.find((l) => l.startsWith("semgrep: "))?.includes("pipeline-default-hardcoded-private-key"), JSON.stringify(closeLines));
}

// ---- C29 (C2): the close postimage scan decides blocking exactly as the full scan does ----------
{
  // Same gitleaks binary, same manifest, same root: the pre-transition check of the close's own generated files must block
  // exactly when the full post-freeze scan would (exit 2), so a close that the final scan refuses is stopped before the
  // irreversible State close, and one the final scan accepts is not stopped early. A missing scanner is coverage, not a block.
  const scenarios = [];
  for (const mode of ["blocking", "warn", "off"]) for (const [binary, path] of [["findings", gitleaksFindings], ["clean", gitleaksClean], ["crash", gitleaksCrash]]) scenarios.push({ mode, binary, env: { PIPELINE_GITLEAKS_PATH: path } });
  scenarios.push({ mode: "blocking", binary: "missing", env: { PIPELINE_GITLEAKS_PATH: join(FIXTURE_ROOT, "does-not-exist") } });
  for (const { mode, binary, env } of scenarios) {
    const rootDir = makeRootDir(`postimage-parity-${mode}-${binary}`);
    writeManifest(rootDir, `schema: pipeline.manifest.v0

gates:
  security:
    mode: ${mode}
    type: automated

security:
  scanners:
    gitleaks:
      enabled: true
    osv-scanner:
      enabled: false
    semgrep:
      enabled: false
    license-check:
      enabled: false
  thresholds:
    block_on:
      - critical
      - high
`);
    writeFileSync(join(rootDir, "README.md"), "fixture\n");
    commitFixture(rootDir);
    mkdirSync(join(rootDir, "specs/feat-parity"), { recursive: true });
    writeFileSync(join(rootDir, "specs/feat-parity/briefing-copy.md"), "generated close artifact\n");
    // In the real close the postimage check runs on the uncommitted close outputs and the full scan on the frozen close commit.
    const post = await scanModule.scanClosePostimages({ rootDir, featureId: "feat-parity", env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
    git(rootDir, "add", "-A");
    git(rootDir, "commit", "-qm", "close commit");
    const full = await runSecurityScan({ rootDir, env, spawnFn: fixtureSpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
    // C72 W2-SEC (C46): the full scan's exit is now decided by the v2 verdict, which also stops for a required capability this gitleaks-only postimage check cannot judge (the manifest
    // above disables osv-scanner); the parity this case pins is with the finding and error rules the postimage check applies, which the verdict names as v1ExitCode.
    assertEqual(`close postimage parity: mode ${mode}, gitleaks ${binary} -> blocks exactly when the full scan exits 2`, [post.blocking, post.scanned], [(full.verdictV2?.v1ExitCode ?? full.exitCode) === 2, 1]);
    assertTrue(`close postimage parity: mode ${mode}, gitleaks ${binary} -> no matched value in the result`, !JSON.stringify(post).includes("fixture-access-key") && !JSON.stringify(post).includes("fixture-api-key"), JSON.stringify(post));
  }
}

// ---- C29 (C2): the real CLI route the one-shot close spawns, with the real gitleaks when this host has a trusted one --------
{
  // The value is generated at run time (random hex behind a key name), so no secret-looking literal lives in this file.
  const rootDir = makeRootDir("postimage-cli");
  writeManifest(rootDir, "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n\nsecurity:\n  scanners:\n    gitleaks:\n      enabled: true\n    osv-scanner:\n      enabled: false\n    semgrep:\n      enabled: false\n    license-check:\n      enabled: false\n");
  writeFileSync(join(rootDir, "README.md"), "fixture\n");
  commitFixture(rootDir);
  const value = createHash("sha256").update(String(Math.random())).digest("hex").slice(0, 40);
  const briefing = join(rootDir, "specs/feat-cli/briefing-copy.md");
  mkdirSync(dirname(briefing), { recursive: true });
  writeFileSync(briefing, `# Briefing copy\n\nservice_api_key = "${value}"\n`);
  const cli = (args) => spawnSync(process.execPath, [fileURLToPath(new URL("./security-scan.mjs", import.meta.url)), "--root", rootDir, ...args], { encoding: "utf8", shell: false });
  const first = cli(["--close-postimages", "feat-cli"]);
  const parsed = (() => { try { return JSON.parse(first.stdout.trim().split("\n").pop()); } catch { return null; } })();
  if (parsed?.status === "scanner-missing") {
    console.log("SKIP  close postimage CLI: no trusted gitleaks on this host (host limitation; the parity block above covers the verdict)");
  } else {
    assertEqual("close postimage CLI: a key in a generated close file stops the close (exit 2, one finding at its path and line)", [first.status, parsed?.blocking, parsed?.findings?.map((f) => [f.path, f.line])], [2, true, [["specs/feat-cli/briefing-copy.md", 3]]]);
    assertTrue("close postimage CLI: the JSON line never carries the matched value", !first.stdout.includes(value) && !first.stderr.includes(value), "the value leaked");
    assertTrue("close postimage CLI: the scan copy under scratch/ is removed", !existsSync(join(rootDir, "scratch")) || spawnSync("find", [join(rootDir, "scratch"), "-name", "close-postimage-scan-*"], { encoding: "utf8" }).stdout.trim() === "", "a scan copy was left behind");
    writeFileSync(briefing, "# Briefing copy\n\nservice_api_key = \"<redacted>\"\n");
    const again = cli(["--close-postimages", "feat-cli"]);
    assertEqual("close postimage CLI: after the source is redacted the identical command passes", [again.status, JSON.parse(again.stdout.trim()).status], [0, "pass"]);
  }
}

// ---- C66 TH (T15): the written evidence carries no absolute working directory ------------------------
{
  const rootDir = makeRootDir("no-abs-paths-root");
  const fakeHome = makeRootDir("no-abs-paths-home");
  writeManifest(rootDir, "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: warn\n    type: automated\n");
  commitFixture(rootDir);
  const env = { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvClean, PIPELINE_SEMGREP_PATH: semgrepClean, HOME: fakeHome };
  // Every scanner child fails with a message that names the repository root and the home directory, as a real tool's stderr does.
  const leakySpawnFn = (cmd, args, opts) => (cmd === process.execPath
    ? spawnSync(cmd, args, { ...opts, shell: false })
    : { status: 3, stdout: "", stderr: `fatal: cannot open ${opts?.cwd ?? rootDir}/leak.txt and ${fakeHome}/.cache/x`, error: undefined });
  const { evidence } = await runSecurityScan({ rootDir, env, spawnFn: leakySpawnFn, timeoutMs: 5000, assessTrustedExecutablePath: mockAssessFixtureBinary });
  const evidenceDir = join(rootDir, "evidence");
  const written = readdirSync(evidenceDir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath ?? d.path, d.name));
  assertTrue("T15: the scan wrote its evidence files", written.some((p) => p.endsWith("security-latest.json")), `files: ${written.join(", ")}`);
  const roots = [rootDir, realpathSync(rootDir), fakeHome, realpathSync(fakeHome)];
  const leaks = written.filter((p) => roots.some((r) => readFileSync(p, "utf8").includes(r)));
  assertEqual("T15: no written evidence file holds the repository root or the home directory", leaks, []);
  assertTrue("T15: the in-memory evidence is the written form (no absolute root either)", !roots.some((r) => JSON.stringify(evidence).includes(r)), "evidence holds an absolute root");
  const reasons = evidence.scanners.map((s) => s.reason ?? "").join("\n");
  assertTrue("T15: a path-bearing reason stays readable, now repository-relative and with ~ for home", reasons.includes("leak.txt") && reasons.includes("~/.cache/x"), reasons);
}

// ---- C66 TH (T23): a skipped tool reads SKIPPED, never "not applicable" -------------------------------
{
  const rootDir = makeRootDir("skipped-not-na-root");
  writeManifest(rootDir, "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n");
  // C72 W2-SEC (C46): without a catalog of its own the project would use the shipped one, which REQUIRES secrets, SCA and SAST, so a tool that did not run reads required-capability-missing
  // (the v2 verdict is the exit authority). The skipped-versus-not-applicable reading this case pins is the one of a capability the plan does not require: an empty project catalog.
  mkdirSync(join(rootDir, "governance", "security-controls"), { recursive: true });
  writeFileSync(join(rootDir, "governance", "security-controls", "catalog.json"), JSON.stringify({ controls: [], moduleAttribution: [] }));
  commitFixture(rootDir);
  const { evidence, verdictV2 } = await runSecurityScan({ rootDir, env: {}, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  const skipped = evidence.scanners.filter((s) => s.reportStatus === "tool-unavailable").map((s) => s.tool);
  assertTrue("T23: the fixture has skipped tools", skipped.length > 0, JSON.stringify(skipped));
  const scope = closeSecurityScope(verdictV2);
  const outcomeOf = (check) => scope.checksNotRun.find((c) => c.check === check)?.outcome;
  assertEqual("T23: the close scope reads a tool that did not run as skipped", [outcomeOf("cap.secrets"), outcomeOf("cap.sca"), outcomeOf("cap.sast")], ["skipped", "skipped", "skipped"]);
  assertEqual("T23: an ecosystem that is absent (no infrastructure files) stays not-applicable", outcomeOf("cap.iac"), "not-applicable");
  assertTrue("T23: the sentence names the skip", describeCloseSecurityScope(scope).includes("cap.secrets (skipped)"), describeCloseSecurityScope(scope));
}

// ---- C68 D6 (A14/X7): the sanctioned writer of the triage receipt of a medium DOM-injection-sink finding -----------------------
{
  const rootDir = makeRootDir("triage-receipt-root");
  const finding = { tool: "semgrep", severity: "medium", rule: "pipeline-default-dom-injection-sink", path: "src/view.js", line: 12, msg: "innerHTML sink" };
  mkdirSync(join(rootDir, "evidence"), { recursive: true });
  writeFileSync(join(rootDir, "evidence", "security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings: [finding], scanners: [] })}\n`);
  const { securityFindingId } = await import("../lib/security-triage-receipt.mjs");
  const id = securityFindingId(finding);
  const cli = (args) => spawnSync(process.execPath, [SCRIPT, "--root", rootDir, ...args], { encoding: "utf8", shell: false });
  const refused = cli(["--record-triage", id, "--decision", "ignore", "--reason", "why"]);
  assertEqual("C68 D6: the triage writer refuses an unknown decision (exit 2, typed code, nothing written)", [refused.status, /TRIAGE-DECISION/u.test(refused.stderr), existsSync(join(rootDir, "project", "security-triage-receipts.json"))], [2, true, false]);
  const recorded = cli(["--record-triage", id, "--decision", "accepted-with-reason", "--reason", "the value is a constant of our own bundle"]);
  const parsed = (() => { try { return JSON.parse(recorded.stdout.trim()); } catch { return null; } })();
  assertEqual("C68 D6: the triage writer records the receipt and runs no scan (exit 0, one JSON line, no new evidence)", [recorded.status, parsed?.findingId, parsed?.decision, existsSync(join(rootDir, "evidence", "security-latest.v2.json"))], [0, id, "accepted-with-reason", false]);
  assertTrue("C68 D6: the usage text names the triage flags", scanModule.SECURITY_SCAN_HELP.includes("--record-triage"), scanModule.SECURITY_SCAN_HELP);
  const half = cli(["--record-triage", id]);
  assertEqual("C68 D6: --record-triage without a decision and a reason is a usage error (exit 1)", half.status, 1);
}

// ---- C71 H (W3/W4, ADR-0093 addendum 2026-11-29; AC-264 binding): every finding at medium or above needs a receipt; the writer reaches them and never a gitleaks finding -------
{
  const rootDir = makeRootDir("triage-every-medium-root");
  const semgrep = (rule, path, line) => ({ tool: "semgrep", severity: "medium", rule, path, line, msg: "m" });
  const findings = [semgrep("pipeline-default-dom-injection-sink", "src/view.js", 12), semgrep("pipeline-default-sql-string-build", "src/db.js", 7), semgrep("pipeline-default-weak-hash", "src/hash.js", 3),
    semgrep("pipeline-default-open-redirect", "src/redirect.js", 21), semgrep("pipeline-default-insecure-random", "src/token.js", 9)];
  const trivy = { tool: "trivy", severity: "medium", rule: "DS-0026", path: "Dockerfile", line: 1, msg: "no healthcheck" };
  const osv = { tool: "osv-scanner", severity: "medium", rule: "GHSA-xxxx-yyyy-zzzz", path: "package-lock.json", line: null, msg: "advisory" };
  const secret = { tool: "gitleaks", severity: "high", rule: "generic-api-key", path: "src/key.js", line: 2, msg: "secret" };
  mkdirSync(join(rootDir, "evidence"), { recursive: true });
  writeFileSync(join(rootDir, "evidence", "security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings: [...findings, trivy, osv, secret], scanners: [] })}\n`);
  const triage = await import("../lib/security-triage-receipt.mjs");
  const cli = (args) => spawnSync(process.execPath, [SCRIPT, "--root", rootDir, ...args], { encoding: "utf8", shell: false });
  assertEqual("C71 H: five medium Semgrep findings, one a DOM sink, plus a Trivy and an osv-scanner medium: seven need a receipt, the gitleaks finding does not", triage.untriagedFindings(rootDir).length, 7);
  const writtenSemgrep = cli(["--record-triage", triage.securityFindingId(findings[1]), "--decision", "accepted-with-reason", "--reason", "parameters are bound"]);
  assertEqual("C71 H: the writer records a receipt for a medium Semgrep finding that is not a DOM sink (exit 0)", writtenSemgrep.status, 0);
  const writtenTrivy = cli(["--record-triage", triage.securityFindingId(trivy), "--decision", "fixed", "--reason", "healthcheck added"]);
  assertEqual("C71 H: the writer records a receipt for a medium Trivy finding (exit 0)", writtenTrivy.status, 0);
  const refusedSecret = cli(["--record-triage", triage.securityFindingId(secret), "--decision", "accepted-with-reason", "--reason", "it is a test key"]);
  assertEqual("C71 H: a gitleaks finding is never triaged: the writer refuses it (exit 2, TRIAGE-UNKNOWN-FINDING)", [refusedSecret.status, /TRIAGE-UNKNOWN-FINDING/u.test(refusedSecret.stderr)], [2, true]);
  assertEqual("C71 H: after two receipts five findings are still open", triage.untriagedFindings(rootDir).length, 5);
}

// ---- C73 S5a (AGY greenfield 2026-11-30; AC-264 closest, PRD and Spec unchanged): one batch call records many receipts; the acceptance limit is named before the first receipt ---------
// The writer's own suite (lib/security-triage-receipt.mjs has no suite of its own): its cases are reached through the CLI and the lib import here.
{
  const triage = await import("../lib/security-triage-receipt.mjs");
  const findingsOf = (count) => Array.from({ length: count }, (_, index) => ({ tool: "semgrep", severity: "medium", rule: "pipeline-default-dom-injection-sink", path: `src/view${index}.js`, line: index + 1, msg: "innerHTML sink" }));
  const rootWith = (name, findings) => {
    const dir = makeRootDir(name);
    mkdirSync(join(dir, "evidence"), { recursive: true });
    writeFileSync(join(dir, "evidence", "security-latest.json"), `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings, scanners: [] })}\n`);
    return dir;
  };
  const cliIn = (dir) => (args) => spawnSync(process.execPath, [SCRIPT, "--root", dir, ...args], { encoding: "utf8", shell: false });
  const receiptsOf = (dir) => { try { return JSON.parse(readFileSync(join(dir, "project", "security-triage-receipts.json"), "utf8")).receipts; } catch { return null; } };
  const REASON = "the value is a constant of our own bundle";

  // (1) the batch form: several ids, ONE decision and reason, each finding its own receipt row
  const batchFindings = findingsOf(3);
  const batchRoot = rootWith("triage-batch-root", batchFindings);
  const ids = batchFindings.map(triage.securityFindingId);
  const batch = cliIn(batchRoot)(["--record-triage", ...ids, "--decision", "accepted-with-reason", "--reason", REASON]);
  assertEqual("C73 S5a: --record-triage <id> <id> <id> records all three with one decision and reason (exit 0)", batch.status, 0);
  assertEqual("C73 S5a: the batch prints one receipt line per finding, exactly the single-id line shape", batch.stdout.trim().split("\n").map((line) => { try { return JSON.parse(line).findingId; } catch { return null; } }), ids);
  assertEqual("C73 S5a: each finding has its own receipt row with the shared decision and reason", (receiptsOf(batchRoot) ?? []).map((row) => [row.findingId, row.decision, row.reason]), ids.map((id) => [id, "accepted-with-reason", REASON]));
  assertEqual("C73 S5a: after the batch no finding is open", triage.untriagedFindings(batchRoot).length, 0);

  // (2) the repeated flag spells the same batch
  const repeatRoot = rootWith("triage-repeat-root", batchFindings);
  const repeated = cliIn(repeatRoot)(["--record-triage", ids[0], "--record-triage", ids[1], "--decision", "fixed", "--reason", "replaced by textContent"]);
  assertEqual("C73 S5a: a repeated --record-triage flag records both findings (exit 0)", [repeated.status, (receiptsOf(repeatRoot) ?? []).map((row) => row.findingId)], [0, [ids[0], ids[1]]]);

  // (3) one unknown id refuses the WHOLE batch, names it, and writes nothing
  const refuseRoot = rootWith("triage-refuse-root", batchFindings);
  const stranger = "sf-0000000000000000";
  const refused = cliIn(refuseRoot)(["--record-triage", ids[0], stranger, ids[1], "--decision", "accepted-with-reason", "--reason", REASON]);
  assertEqual("C73 S5a: a batch with an unknown id is refused whole (exit 2, TRIAGE-UNKNOWN-FINDING, the id named, no receipt file)", [refused.status, /TRIAGE-UNKNOWN-FINDING/u.test(refused.stderr), refused.stderr.includes(stranger), receiptsOf(refuseRoot)], [2, true, true, null]);
  const malformed = cliIn(refuseRoot)(["--record-triage", ids[0], "not-an-id", "--decision", "fixed", "--reason", "x"]);
  assertEqual("C73 S5a: a malformed id in a batch is refused whole as well, and named", [malformed.status, /TRIAGE-FINDING-ID/u.test(malformed.stderr), malformed.stderr.includes("not-an-id"), receiptsOf(refuseRoot)], [2, true, true, null]);

  // (4) the limit is named UP FRONT (the pending-triage lines of every scan) and again when a receipt would exceed it
  assertEqual("C73 S5a: the acceptance limit is the one constant of 8 accepted-with-reason entries", triage.MAX_ACCEPTED_TRIAGE_ENTRIES, 8);
  const manyFindings = findingsOf(11);
  const manyRoot = rootWith("triage-limit-root", manyFindings);
  const pendingLines = scanModule.formatPendingTriageLines(manyRoot).join("\n");
  assertTrue("C73 S5a: eleven pending findings: the lines state the count, the limit and how many to fix, before any record-triage", pendingLines.includes("11 findings need triage; acceptance admits at most 8 accepted-with-reason entries: fix at least 3"), pendingLines);
  const fewRoot = rootWith("triage-few-root", findingsOf(3));
  assertTrue("C73 S5a: three pending findings fit the limit: no limit sentence", !scanModule.formatPendingTriageLines(fewRoot).join("\n").includes("acceptance admits at most"), scanModule.formatPendingTriageLines(fewRoot).join("\n"));
  const manyIds = manyFindings.map(triage.securityFindingId);
  const underLimit = cliIn(manyRoot)(["--record-triage", ...manyIds.slice(0, 8), "--decision", "accepted-with-reason", "--reason", REASON]);
  assertEqual("C73 S5a: eight accepted entries are within the limit: no warning (exit 0)", [underLimit.status, underLimit.stderr.includes("at most 8")], [0, false]);
  const overLimit = cliIn(manyRoot)(["--record-triage", manyIds[8], "--decision", "accepted-with-reason", "--reason", REASON]);
  assertEqual("C73 S5a: the ninth accepted receipt still records (exit 0) and warns that the acceptance admits at most 8", [overLimit.status, /at most 8/u.test(overLimit.stderr), /warning/iu.test(overLimit.stderr)], [0, true, true]);
  const fixedOne = cliIn(manyRoot)(["--record-triage", manyIds[9], "--decision", "fixed", "--reason", "replaced by textContent"]);
  assertEqual("C73 S5a: a receipt that is `fixed` is no dismissal and never warns", [fixedOne.status, fixedOne.stderr.includes("at most 8")], [0, false]);

  // (5) C75 K (R-13): one call over a list with ONE REASON PER FINDING (--record-triage-file <json under scratch/>): the same single receipts, one atomic write, one bad entry refuses the whole list and names it
  const listFile = (dir, name, entries) => { mkdirSync(join(dir, "scratch"), { recursive: true }); writeFileSync(join(dir, "scratch", name), typeof entries === "string" ? entries : JSON.stringify(entries)); return `scratch/${name}`; };
  const listRoot = rootWith("triage-list-root", batchFindings);
  const reasons = ["constant of bundle A", "constant of bundle B", "constant of bundle C"];
  const listed = cliIn(listRoot)(["--record-triage-file", listFile(listRoot, "triage.json", ids.map((id, index) => ({ id, decision: index === 2 ? "fixed" : "accepted-with-reason", reason: reasons[index] })))]);
  assertEqual("C75 K: --record-triage-file records every listed finding (exit 0), one stdout line per receipt", [listed.status, listed.stdout.trim().split("\n").length], [0, 3]);
  assertEqual("C75 K: each finding keeps ITS OWN decision and reason in its own single-receipt row", (receiptsOf(listRoot) ?? []).map((row) => [row.findingId, row.decision, row.reason, row.expiresAt !== undefined]), ids.map((id, index) => [id, index === 2 ? "fixed" : "accepted-with-reason", reasons[index], index !== 2]));
  assertEqual("C75 K: after the list no finding is open", triage.untriagedFindings(listRoot).length, 0);
  const badRoot = rootWith("triage-list-bad-root", batchFindings);
  const badUnknown = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "a.json", [{ id: ids[0], decision: "fixed", reason: "ok" }, { id: stranger, decision: "fixed", reason: "ok" }])]);
  assertEqual("C75 K: an unknown id in the list refuses the whole list, names the id, writes nothing", [badUnknown.status, /TRIAGE-UNKNOWN-FINDING/u.test(badUnknown.stderr), badUnknown.stderr.includes(stranger), receiptsOf(badRoot)], [2, true, true, null]);
  const badReason = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "b.json", [{ id: ids[0], decision: "fixed", reason: "ok" }, { id: ids[1], decision: "fixed", reason: "  " }])]);
  assertEqual("C75 K: a blank reason of one entry refuses the whole list and names that finding", [badReason.status, /TRIAGE-REASON/u.test(badReason.stderr), badReason.stderr.includes(ids[1]), receiptsOf(badRoot)], [2, true, true, null]);
  const badLong = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "c.json", [{ id: ids[0], decision: "fixed", reason: "x".repeat(2001) }])]);
  assertEqual("C75 K: an oversized reason is refused in the list as in the single form", [badLong.status, /TRIAGE-REASON/u.test(badLong.stderr), receiptsOf(badRoot)], [2, true, null]);
  const badDecision = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "d.json", [{ id: ids[0], decision: "ignore", reason: "ok" }])]);
  assertEqual("C75 K: an unknown decision in the list is refused", [badDecision.status, /TRIAGE-DECISION/u.test(badDecision.stderr), receiptsOf(badRoot)], [2, true, null]);
  const dup = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "e.json", [{ id: ids[0], decision: "fixed", reason: "one" }, { id: ids[0], decision: "fixed", reason: "two" }])]);
  assertEqual("C75 K: the same id twice in one list is refused whole (two reasons for one finding are ambiguous)", [dup.status, /TRIAGE-FINDING-ID/u.test(dup.stderr), receiptsOf(badRoot)], [2, true, null]);
  for (const [label, content] of [["not json", "{nope"], ["not an array", "{}"], ["empty array", "[]"], ["entry with an extra key", [{ id: ids[0], decision: "fixed", reason: "ok", extra: 1 }]], ["entry without a reason", [{ id: ids[0], decision: "fixed" }]]]) {
    const refusedFile = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "f.json", content)]);
    assertEqual(`C75 K: a list file that is ${label} is refused (exit 2, TRIAGE-BATCH-FILE), nothing written`, [refusedFile.status, /TRIAGE-BATCH-FILE/u.test(refusedFile.stderr), receiptsOf(badRoot)], [2, true, null]);
  }
  for (const outside of ["../escape.json", "evidence/security-latest.json", "scratch/missing.json"]) {
    const refusedPath = cliIn(badRoot)(["--record-triage-file", outside]);
    assertEqual(`C75 K: the list file ${outside} is refused (only an existing repo-relative file under scratch/)`, [refusedPath.status, /TRIAGE-BATCH-FILE/u.test(refusedPath.stderr), receiptsOf(badRoot)], [2, true, null]);
  }
  const mixed = cliIn(badRoot)(["--record-triage-file", listFile(badRoot, "g.json", [{ id: ids[0], decision: "fixed", reason: "ok" }]), "--decision", "fixed"]);
  assertEqual("C75 K: the list form takes no --decision, --reason or --record-triage (usage error, exit 1)", [mixed.status, receiptsOf(badRoot)], [1, null]);
  assertTrue("C75 K: the usage text names the list form", scanModule.SECURITY_SCAN_HELP.includes("--record-triage-file"), scanModule.SECURITY_SCAN_HELP);
  const overListRoot = rootWith("triage-list-limit-root", manyFindings);
  const overList = cliIn(overListRoot)(["--record-triage-file", listFile(overListRoot, "h.json", manyIds.slice(0, 9).map((id) => ({ id, decision: "accepted-with-reason", reason: REASON })))]);
  assertEqual("C75 K: nine dismissals in one list record and warn about the acceptance limit exactly like the batch form", [overList.status, /at most 8/u.test(overList.stderr)], [0, true]);
  // the pending lines name the list form when more than one finding is pending, and only then
  assertTrue("C75 K: several pending findings: the pending lines name the one-reason-per-finding list form", scanModule.formatPendingTriageLines(fewRoot).join("\n").includes("--record-triage-file scratch/"), scanModule.formatPendingTriageLines(fewRoot).join("\n"));
  const oneRoot = rootWith("triage-one-root", findingsOf(1));
  assertTrue("C75 K: one pending finding: the list form is not mentioned", !scanModule.formatPendingTriageLines(oneRoot).join("\n").includes("--record-triage-file"), scanModule.formatPendingTriageLines(oneRoot).join("\n"));
}

// ---- C73 G10a (C46 rest; AC-264 closest, PRD and Spec unchanged): passed, not applicable, skipped and missing are four separate answers -------------------------------------------
// The v2 verdict reads an optional capability whose tool should have run but is absent as "not-applicable" and names it in `skippedCapabilities`; the printed lists used to fold it into "not applicable",
// beside the capabilities that have nothing to scan. The one-line form is what the close and the acceptance can print as the security line.
{
  const verdict = {
    coverage: { passed: ["cap.secrets"], notApplicable: ["cap.iac", "cap.sca"], requiredCapabilityMissing: [{ capabilityId: "cap.sast", tool: "semgrep", reason: "semgrep is not installed", why: "cap.sast is required by the plan" }], other: [] },
    skippedCapabilities: { "cap.iac": "trivy is not installed" },
  };
  const lines = scanModule.formatV2CoverageLines(verdict);
  const lineOf = (label) => lines.find((line) => line.trimStart().startsWith(label)) ?? "";
  assertEqual("C73 G10a: the not-applicable list holds only what has nothing to scan", lineOf("not applicable:").trim(), "not applicable: cap.sca");
  assertTrue("C73 G10a: a skipped optional capability has its own list with the reason, apart from not applicable", /^skipped \(tool unavailable\): cap\.iac \(trivy is not installed\)$/u.test(lineOf("skipped (tool unavailable):").trim()), lines);
  assertTrue("C73 G10a: the existing passed and required-capability-missing lines stay as they were", lineOf("passed:").trim() === "passed: cap.secrets" && lineOf("required-capability-missing:").trim() === "required-capability-missing: cap.sast", lines);
  const one = typeof scanModule.formatSecurityCoverageLine === "function" ? scanModule.formatSecurityCoverageLine(verdict) : null;
  assertEqual("C73 G10a: the one-line security status names the four answers separately", one, "Security coverage -- passed: cap.secrets; not applicable: cap.sca; skipped (tool unavailable): cap.iac; required but missing: cap.sast");
  const clean = typeof scanModule.formatSecurityCoverageLine === "function" ? scanModule.formatSecurityCoverageLine({ coverage: { passed: ["cap.sast"], notApplicable: [], requiredCapabilityMissing: [], other: [] } }) : null;
  assertEqual("C73 G10a: an empty answer reads none, never a blank, and a verdict without skippedCapabilities reads as before", clean, "Security coverage -- passed: cap.sast; not applicable: none; skipped (tool unavailable): none; required but missing: none");
  assertEqual("C73 G10a: no coverage record, no line", typeof scanModule.formatSecurityCoverageLine === "function" ? scanModule.formatSecurityCoverageLine({}) : "missing", null);
  assertEqual("C73 G10a: no verdict, no lines (unchanged)", scanModule.formatV2CoverageLines(null), []);
}

// ===============================================================================================
// C75 GW-17 (PO tile 2026-12-02): cap.sca (osv-scanner) is required only where the project carries package sources.
// The plugin catalogue gates the SCA control `when-true:repo.hasPackageSources`; the input comes from the tracked files
// (the names lib/sbom-close.mjs reads), so a project without any dependency file no longer needs osv-scanner at the
// plan gate, the close pre-check or the scan, while a project with one still does; files that cannot be listed leave the input absent.
// ===============================================================================================
{
  const gateYaml = "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n";
  const absentEnv = { PIPELINE_GITLEAKS_PATH: join(BIN_DIR, "absent-gitleaks"), PIPELINE_OSV_SCANNER_PATH: join(BIN_DIR, "absent-osv-scanner"), PIPELINE_SEMGREP_PATH: join(BIN_DIR, "absent-semgrep") };
  const plain = makeRootDir("c75-gw17-no-package-sources");
  writeManifest(plain, gateYaml); writeFileSync(join(plain, "README.md"), "no dependency file\n"); commitFixture(plain);
  const plainFacts = scanModule.securityCapabilityPlanFacts(plain, { env: absentEnv });
  assertEqual("C75 GW-17: no dependency file: the capability plan facts do not require cap.sca", [plainFacts.active, plainFacts.required], [true, ["cap.sast", "cap.secrets"]]);
  assertEqual("C75 GW-17: no dependency file: osv-scanner is not named as missing", plainFacts.missing.map((item) => item.capabilityId), ["cap.sast", "cap.secrets"]);
  const sourced = makeRootDir("c75-gw17-package-sources");
  writeManifest(sourced, gateYaml); mkdirSync(join(sourced, "web")); writeFileSync(join(sourced, "web", "package-lock.json"), "{}\n"); commitFixture(sourced);
  const sourcedFacts = scanModule.securityCapabilityPlanFacts(sourced, { env: absentEnv });
  assertEqual("C75 GW-17: a tracked lockfile (any depth): cap.sca stays required and missing without osv-scanner", [sourcedFacts.required, sourcedFacts.missing.map((item) => item.capabilityId)], [["cap.sast", "cap.sca", "cap.secrets"], ["cap.sast", "cap.sca", "cap.secrets"]]);
  const unlisted = makeRootDir("c75-gw17-unlisted");
  writeManifest(unlisted, gateYaml); writeFileSync(join(unlisted, "README.md"), "not a git work tree\n");
  assertEqual("C75 GW-17: files that cannot be listed leave the input absent, so cap.sca stays required (fail closed)", scanModule.securityCapabilityPlanFacts(unlisted, { env: absentEnv }).required, ["cap.sast", "cap.sca", "cap.secrets"]);
  // The scan itself: osv-scanner missing, no dependency file -> cap.sca is not applicable (not a missing required capability); with a lockfile it is missing.
  const plainScan = await runSecurityScan({ rootDir: plain, env: absentEnv, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("C75 GW-17: scan without a dependency file: cap.sca is not required, so it is not a missing required capability", plainScan.verdictV2?.coverage?.requiredCapabilityMissing?.map((item) => item.capabilityId).sort(), ["cap.sast", "cap.secrets"]);
  const sourcedScan = await runSecurityScan({ rootDir: sourced, env: absentEnv, spawnFn: fixtureSpawnFn, timeoutMs: 5000 });
  assertEqual("C75 GW-17: scan with a lockfile: cap.sca is still a missing required capability without osv-scanner", sourcedScan.verdictV2?.coverage?.requiredCapabilityMissing?.map((item) => item.capabilityId).sort(), ["cap.sast", "cap.sca", "cap.secrets"]);
}

// ---- C88-B1 (AC-264): resolved branch push remote is preserved across detached snapshot materialization ----
{
  const trackedRoot = makeRootDir("c88-b1-two-remote-tracked");
  writeManifest(trackedRoot, "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n\nsecurity:\n  scanners:\n    license-check:\n      enabled: false\n");
  writeFileSync(join(trackedRoot, "governed.txt"), "committed candidate bytes\n");
  git(trackedRoot, "init", "-q", "-b", "main");
  git(trackedRoot, "config", "user.name", "Security Fixture");
  git(trackedRoot, "config", "user.email", "security-fixture@example.invalid");
  git(trackedRoot, "remote", "add", "origin", "https://example.invalid/pipeline/origin.git");
  git(trackedRoot, "remote", "add", "upstream", "https://example.invalid/pipeline/upstream.git");
  git(trackedRoot, "config", "branch.main.remote", "upstream");
  git(trackedRoot, "add", "-A");
  git(trackedRoot, "commit", "-qm", "c88-b1 fixture");

  const candidate = observeCandidate(trackedRoot, null);
  assertEqual("C88-B1: clean 2-remote repo with tracked upstream resolves candidate before snapshot", [candidate.status, candidate.destination], ["clean", "remote"]);

  const snapshot = materializeCandidate(trackedRoot, candidate, null);
  assertEqual("C88-B1: materializeCandidate succeeds on clean 2-remote repo without snapshot-identity-mismatch", { ok: snapshot.ok, reason: snapshot.reason ?? null }, { ok: true, reason: null });
  if (snapshot.ok) cleanupCandidateSnapshot(trackedRoot, snapshot);

  const full = await runSecurityScan({
    rootDir: trackedRoot,
    env: { PIPELINE_GITLEAKS_PATH: gitleaksClean, PIPELINE_OSV_SCANNER_PATH: osvNoPackageSources, PIPELINE_SEMGREP_PATH: semgrepClean },
    spawnFn: fixtureSpawnFn,
    timeoutMs: 5000,
    assessTrustedExecutablePath: mockAssessFixtureBinary,
  });
  assertEqual("C88-B1: full scan on 2-remote tracked repo exits 0 with verified snapshot", [full.exitCode, full.evidence.candidate.snapshot.verifiedBeforeAfter, full.evidence.scanners.some((s) => s.reason === "snapshot-identity-mismatch")], [0, true, false]);

  git(trackedRoot, "checkout", "-q", "--detach", "HEAD");
  const detachedCandidate = observeCandidate(trackedRoot, null);
  assertEqual("C88-B1: detached 2-remote repo without --remote stays refused (remote-ambiguous)", [detachedCandidate.status, detachedCandidate.reason], ["unsupported", "remote-ambiguous"]);
  const detachedSnapshot = materializeCandidate(trackedRoot, detachedCandidate, null);
  assertEqual("C88-B1: materializeCandidate refuses detached 2-remote candidate with remote-ambiguous", [detachedSnapshot.ok, detachedSnapshot.reason], [false, "remote-ambiguous"]);
}

// ---- C105-S2: printSummary names up to 5 partially parsed files alongside the count ----
{
  const captureSummary = (files) => {
    const lines = [];
    const origLog = console.log;
    console.log = (...args) => lines.push(args.join(" "));
    try {
      if (typeof scanModule.printSummary !== "function") return null;
      scanModule.printSummary({
        exitCode: 0,
        thresholds: { block_on: ["high", "critical"] },
        scanners: [
          {
            tool: "semgrep",
            status: "PASS",
            classification: "success",
            findingCount: 0,
            coverage: { status: "degraded", reason: "partial-parsing", files },
          },
        ],
      });
    } finally {
      console.log = origLog;
    }
    return lines.join("\n");
  };

  const oneOut = captureSummary(["tools/checks/foo.mjs"]);
  assertTrue("C105-S2: printSummary is exported and names 1 partially parsed file", typeof oneOut === "string" && oneOut.includes("1 files partially parsed") && oneOut.includes("(tools/checks/foo.mjs)"), oneOut);

  const manyFiles = ["a.mjs", "b.mjs", "c.mjs", "d.mjs", "e.mjs", "f.mjs", "g.mjs"];
  const manyOut = captureSummary(manyFiles);
  assertTrue(
    "C105-S2: printSummary caps partially parsed files at 5 with ellipsis",
    typeof manyOut === "string" && manyOut.includes("7 files partially parsed") && manyOut.includes("(a.mjs, b.mjs, c.mjs, d.mjs, e.mjs, ...)") && !manyOut.includes("f.mjs"),
    manyOut,
  );
}

// ---- Summary -------------------------------------------------------------------------------------
try {
  rmSync(FIXTURE_ROOT, { recursive: true, force: true });
} catch {
  /* temp cleanup is best-effort */
}
const total = pass + failures.length;
console.log(`\n${pass}/${total} cases passed.`);
if (failures.length > 0) {
  console.log("Failures:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
