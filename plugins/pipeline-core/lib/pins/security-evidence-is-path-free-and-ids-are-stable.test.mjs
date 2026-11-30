// SPDX-License-Identifier: SUL-1.0
// Regression pin for C72 W2-SEC (Windows field report of an existing web project, osv-scanner v2; criterion AC-264, PRD and Spec unchanged).
//
// Acceptance, written from the report, not from the code:
//   P1 osv-scanner prints the temporary candidate worktree path with forward slashes while the Windows root uses backslashes: the evidence scrub matches
//      path separators as [\\/]+ segment by segment and the drive letter case-insensitively for a Windows-shaped root, so C:\Users\x\..., C:/Users/x/... and
//      c:/users/x/... all relativize; a POSIX root stays case-sensitive and a root still matches only at a path boundary;
//   P2 the osv adapter itself reports a path relative to the scan root (and to its realpath), normalized to "/", as the semgrep adapter does, so the finding id
//      (a hash over tool, rule, path and line) never contains the random name of the temporary snapshot folder;
//   P3 two scans of the same content from two different temporary roots (one behind a symbolic link) write the identical finding id and no absolute path
//      reaches any written evidence file;
//   P4 a scan names a pending security triage at once (so ONESHOT-SECURITY-TRIAGE-PENDING never first appears at the close).
// Neutral fixture names only: no real user name or machine path.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { relativizeEvidencePaths } from "../../scripts/security-scan-cli-support.mjs";
import { run as runOsv } from "../../scripts/security-adapters/osv-scanner.mjs";
import * as scanModule from "../../scripts/security-scan.mjs"; // a namespace, so a missing export fails only its own case
const { runSecurityScan } = scanModule;
const formatPendingTriageLines = (...args) => scanModule.formatPendingTriageLines(...args);
import { securityFindingId } from "../security-triage-receipt.mjs";

const SNAPSHOT = "C:\\Users\\tester\\AppData\\Local\\Temp\\pipeline-security-candidate-aaaa";
const SNAPSHOT_ROOT = `${SNAPSHOT}\\tree`;

test("P1 a Windows-shaped root relativizes in every spelling osv-scanner or the OS may print", () => {
  const scrub = { roots: [SNAPSHOT_ROOT, SNAPSHOT], homes: ["C:\\Users\\tester"] };
  const clean = (value) => relativizeEvidencePaths(value, scrub);
  assert.equal(clean("C:\\Users\\tester\\AppData\\Local\\Temp\\pipeline-security-candidate-aaaa\\tree\\package-lock.json"), "package-lock.json");
  assert.equal(clean("C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree/package-lock.json"), "package-lock.json");
  assert.equal(clean("c:/users/tester/appdata/local/temp/pipeline-security-candidate-aaaa/tree/web/yarn.lock"), "web/yarn.lock");
  assert.equal(clean("C:\\Users\\tester/AppData\\Local/Temp/pipeline-security-candidate-aaaa/tree/pom.xml"), "pom.xml");
  assert.equal(clean("C:/Users//tester/AppData/Local/Temp/pipeline-security-candidate-aaaa\\\\tree/a.lock"), "a.lock");
  assert.equal(clean("C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree"), ".");
  assert.equal(clean("scanned c:/users/tester/appdata/local/temp/pipeline-security-candidate-aaaa/tree/x and C:/Users/tester/Documents/notes.txt"), "scanned x and ~/Documents/notes.txt");
  assert.deepEqual(clean({ findings: [{ path: "C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree/a.json" }] }), { findings: [{ path: "a.json" }] });
});

test("P1 the boundaries hold: another folder with the same prefix, and a POSIX root in another case, are not matched", () => {
  const scrub = { roots: [SNAPSHOT_ROOT, "/tmp/Pipeline-Root"], homes: ["C:\\Users\\tester"] };
  assert.equal(relativizeEvidencePaths("C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree2/a.json", scrub), "~/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree2/a.json", "the sibling folder 'tree2' is not the root 'tree'; only the home matches");
  assert.equal(relativizeEvidencePaths("C:/Users/tester/AppData/Local/Temp/other-folder/a.json", scrub), "~/AppData/Local/Temp/other-folder/a.json");
  assert.equal(relativizeEvidencePaths("C:/Users/tester2/x", scrub), "C:/Users/tester2/x");
  assert.equal(relativizeEvidencePaths("/tmp/pipeline-root/a.json", scrub), "/tmp/pipeline-root/a.json", "a POSIX root is case-sensitive");
  assert.equal(relativizeEvidencePaths("/tmp/Pipeline-Root/a.json", scrub), "a.json");
  assert.equal(relativizeEvidencePaths("/tmp/Pipeline-Rootx/a.json", scrub), "/tmp/Pipeline-Rootx/a.json");
});

const V2 = { status: 0, stdout: "osv-scanner version: 2.0.0\n", stderr: "" };
const report = (...paths) => JSON.stringify({ results: paths.map((path) => ({ source: { path, type: "lockfile" }, packages: [{ package: { name: "left-pad", version: "1.0.0" }, vulnerabilities: [{ id: "GHSA-aaaa-bbbb-cccc", database_specific: { severity: "MEDIUM" }, summary: "s" }], groups: [{ ids: ["GHSA-aaaa-bbbb-cccc"] }] }] })) });
const scanWith = (rootDir, ...paths) => runOsv({ rootDir, config: { binaryPath: "osv-fixture" }, timeoutMs: 5000, spawnFn: (_c, args) => (args[0] === "--version" ? V2 : { status: 1, stdout: report(...paths), stderr: "" }) });

test("P2 the osv adapter reports root-relative forward-slash paths for a Windows root printed with forward slashes, in any drive-letter case", async () => {
  const result = await scanWith(SNAPSHOT_ROOT, "C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree/package-lock.json", "c:\\users\\tester\\appdata\\local\\temp\\pipeline-security-candidate-aaaa\\tree\\web\\yarn.lock");
  assert.equal(result.status, "FINDINGS");
  assert.deepEqual(result.findings.map((finding) => finding.path), ["package-lock.json", "web/yarn.lock"]);
});

test("P2 the osv adapter reports root-relative paths for a POSIX root and for its realpath, and leaves a path outside the root alone", { skip: process.platform === "win32" ? "symbolic link fixture" : false }, async (t) => {
  const base = mkdtempSync(join(tmpdir(), "osv-path-pin-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, "real"));
  const linked = join(base, "link");
  symlinkSync(join(base, "real"), linked, "dir");
  const real = realpathSync(linked);
  const result = await scanWith(linked, `${real}/package-lock.json`, `${linked}/a/pom.xml`, "/elsewhere/other.lock");
  assert.deepEqual(result.findings.map((finding) => finding.path), ["package-lock.json", "a/pom.xml", "/elsewhere/other.lock"]);
});

test("P2 the finding id of the same vulnerability is the same from two different roots", async () => {
  const a = await scanWith(SNAPSHOT_ROOT, "C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-aaaa/tree/package-lock.json");
  const otherRoot = "C:\\Users\\tester\\AppData\\Local\\Temp\\pipeline-security-candidate-bbbb\\tree";
  const b = await scanWith(otherRoot, "C:/Users/tester/AppData/Local/Temp/pipeline-security-candidate-bbbb/tree/package-lock.json");
  assert.equal(securityFindingId(a.findings[0]), securityFindingId(b.findings[0]));
});

// --- P3: end to end through runSecurityScan ----------------------------------------------------------------------------------------------------------
const FIXTURE_BASE = mkdtempSync(join(tmpdir(), "security-path-free-pin-"));
after(() => { try { rmSync(FIXTURE_BASE, { recursive: true, force: true }); } catch { /* best effort */ } });
const BIN = join(FIXTURE_BASE, "bin");
mkdirSync(BIN);
function fixtureBinary(name, body) {
  const path = join(BIN, process.platform === "win32" ? `${name}.cmd` : name);
  if (process.platform === "win32") { writeFileSync(join(BIN, `${name}.mjs`), body); writeFileSync(path, `@echo off\r\nnode "${join(BIN, `${name}.mjs`)}" %*\r\n`); } else { writeFileSync(path, `#!/usr/bin/env node\n${body}`); chmodSync(path, 0o755); }
  return path;
}
const gitleaks = fixtureBinary("gitleaks-clean", `import { writeFileSync } from "node:fs"; const a = process.argv.slice(2); writeFileSync(a[a.indexOf("--report-path") + 1], "[]");\n`);
const semgrep = fixtureBinary("semgrep-clean", `process.stdout.write(JSON.stringify({ results: [] }));\n`);
// Prints what a real osv-scanner prints: the ABSOLUTE, symlink-resolved path of the lockfile under the root it was given, with forward slashes.
const osv = fixtureBinary("osv-medium", `import { realpathSync } from "node:fs";
if (process.argv.includes("--version")) { process.stdout.write("osv-scanner version: 2.0.3\\n"); process.exit(0); }
const root = realpathSync(process.argv[process.argv.indexOf("-r") + 1]).split("\\\\").join("/");
process.stdout.write(JSON.stringify({ results: [{ source: { path: root + "/package-lock.json", type: "lockfile" }, packages: [{ package: { name: "left-pad", version: "1.0.0" }, vulnerabilities: [{ id: "GHSA-aaaa-bbbb-cccc", database_specific: { severity: "MEDIUM" }, summary: "s" }], groups: [{ ids: ["GHSA-aaaa-bbbb-cccc"] }] }] }] }));
process.exit(1);
`);
const trusted = (path) => (typeof path === "string" && path.startsWith(BIN) ? { ok: true, path } : { ok: false, status: "untrusted_path" });
const git = (cwd, ...args) => { const r = spawnSync("git", args, { cwd, encoding: "utf8", shell: false }); if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };

async function scanFromTemp(label) {
  const real = join(FIXTURE_BASE, `${label}-real`); mkdirSync(real);
  const link = join(FIXTURE_BASE, `${label}-link`); symlinkSync(real, link, "dir"); // the snapshot is made under the symbolic link, the scanner resolves it
  const rootDir = join(FIXTURE_BASE, `${label}-repo`); mkdirSync(rootDir);
  writeFileSync(join(rootDir, "README.md"), "same bytes\n");
  git(rootDir, "init", "-q"); git(rootDir, "config", "user.name", "Pin Fixture"); git(rootDir, "config", "user.email", "pin@example.invalid");
  git(rootDir, "remote", "add", "origin", "https://example.invalid/pipeline/pin.git"); git(rootDir, "add", "-A"); git(rootDir, "commit", "-qm", "pin fixture");
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = link;
  try {
    const result = await runSecurityScan({ rootDir, env: { PIPELINE_GITLEAKS_PATH: gitleaks, PIPELINE_SEMGREP_PATH: semgrep, PIPELINE_OSV_SCANNER_PATH: osv }, timeoutMs: 20000, assessTrustedExecutablePath: trusted });
    const written = [];
    const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { const full = join(dir, entry.name); if (entry.isDirectory()) walk(full); else written.push([full, readFileSync(full, "utf8")]); } };
    walk(join(rootDir, "evidence"));
    return { result, written, forbidden: [real, link, realpathSync(real), rootDir, realpathSync(rootDir), FIXTURE_BASE] };
  } finally {
    if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved;
  }
}

test("P3 two scans from two different temporary roots write the identical finding id and no absolute path reaches any written evidence file", { skip: process.platform === "win32" ? "symbolic link fixture" : false }, async () => {
  const first = await scanFromTemp("a");
  const second = await scanFromTemp("b");
  for (const { result, written, forbidden } of [first, second]) {
    const osvFindings = result.evidence.findings.filter((finding) => finding.tool === "osv-scanner");
    assert.equal(osvFindings.length, 1);
    assert.equal(osvFindings[0].path, "package-lock.json");
    assert.ok(written.length >= 3, "the v1 evidence, the v2 envelope and the verdict are written");
    for (const [file, text] of written) for (const needle of forbidden) assert.equal(text.includes(needle), false, `${file} carries the absolute path ${needle}`);
  }
  const ids = [first, second].map(({ result }) => securityFindingId(result.evidence.findings.find((finding) => finding.tool === "osv-scanner")));
  assert.equal(ids[0], ids[1], "the finding id does not depend on the temporary folder");
});

// --- P4 ---------------------------------------------------------------------------------------------------------------------------------------------
test("P4 a scan names a pending security triage with the finding id and the command that records the receipt; a recorded receipt clears the line", (t) => {
  const root = mkdtempSync(join(tmpdir(), "security-triage-early-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const finding = { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "m" };
  mkdirSync(join(root, "evidence")); mkdirSync(join(root, "project"));
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings: [finding], execution: {} }));
  const lines = formatPendingTriageLines(root);
  assert.ok(lines.length >= 2, lines.join("\n"));
  assert.match(lines.join("\n"), new RegExp(securityFindingId(finding)));
  assert.match(lines.join("\n"), /--record-triage/u);
  assert.match(lines.join("\n"), /before the close|close/u);
  writeFileSync(join(root, "project", "security-triage-receipts.json"), JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: [{ findingId: securityFindingId(finding), decision: "fixed", reason: "r", recordedAt: "2026-11-30T00:00:00.000Z" }] }));
  assert.deepEqual(formatPendingTriageLines(root), []);
  assert.deepEqual(formatPendingTriageLines(join(root, "nowhere")), [], "no evidence, no line, never a throw");
});
