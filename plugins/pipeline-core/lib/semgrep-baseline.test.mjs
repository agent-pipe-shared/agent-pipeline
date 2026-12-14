// SPDX-License-Identifier: SUL-1.0
// C28e (PO tile 2026-11-12, D242, ADR-0093): a Semgrep finding blocks only when the feature introduced it; older findings are listed, not blocking.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { baselineFeatureId, blockingFindings, existingInAddedFiles, existingSemgrepFindings, formatSemgrepBaselineLines, resolveSemgrepBaseline, unmatchedNewFindings } from "./semgrep-baseline.mjs";
import { featureRangeBase, featureRangeCommitSplit } from "./close-commit-split.mjs";
import { runSecurityScan } from "../scripts/security-scan.mjs";
import { assessTrustedExecutablePath } from "../scripts/tool-identity.mjs";

const finding = (rule, path, line, severity = "high", tool = "semgrep") => ({ tool, severity, rule, path, line, msg: rule });

test("the verdict: a blocking-severity finding blocks unless the applied baseline names it as existing; other tools are never exempt", () => {
  const legacy = finding("r1", "/snap/a.py", 2);
  const fresh = finding("r1", "/snap/b.py", 2);
  const secret = finding("leak", "/snap/a.py", 2, "high", "gitleaks");
  const medium = finding("r2", "/snap/c.py", 1, "medium");
  const all = [legacy, fresh, secret, medium];
  assert.deepEqual(blockingFindings(all, ["critical", "high"]), [legacy, fresh, secret], "no baseline: every blocking severity blocks");
  const applied = { status: "applied", existing: [{ rule: "r1", path: "/snap/a.py", line: 2, severity: "high" }] };
  assert.deepEqual(blockingFindings(all, ["critical", "high"], applied), [fresh, secret]);
  assert.deepEqual(blockingFindings(all, ["critical", "high"], { ...applied, status: "unavailable" }), [legacy, fresh, secret], "an unavailable baseline exempts nothing");
});

test("existing findings are matched by rule, relative path and line across two worktrees; an unrelatable path is never existing", () => {
  const full = [finding("r1", "/one/tree/a.py", 2), finding("r1", "/one/tree/b.py", 2), finding("r1", "/elsewhere/c.py", 3), finding("r2", "/one/tree/d.py", 1, "medium")];
  const fresh = [finding("r1", "/two/tree/b.py", 2)];
  const rel = (root) => (path) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null);
  const existing = existingSemgrepFindings(full, fresh, ["high"], { fullPath: rel("/one/tree"), newPath: rel("/two/tree") });
  assert.deepEqual(existing, [{ rule: "r1", path: "/one/tree/a.py", file: "a.py", line: 2, severity: "high" }]);
  const lines = formatSemgrepBaselineLines({ status: "applied", featureId: "probe-feature", commit: "a".repeat(40), existing, newCount: 1 });
  assert.match(lines[0], /1 finding\(s\) at a blocking severity existed before the feature and are listed, not blocking; 1 are new and block/u);
  assert.match(lines[1], /existing high r1 a\.py:2/u);
  assert.match(formatSemgrepBaselineLines({ status: "unavailable", code: "SEMGREP-BASELINE-NO-FEATURE", reason: "x" })[0], /Every Semgrep finding at a blocking severity blocks/u);
  assert.deepEqual(formatSemgrepBaselineLines({ status: "not-needed" }), []);
});

test("fail closed: a new finding without a counterpart in the full scan, or an existing finding in an added file, is detected", () => {
  const rel = (root) => (path) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null);
  const full = [finding("tooling.rules.probe", "/one/a.py", 2), finding("tooling.rules.probe", "/one/b.py", 2)];
  assert.equal(unmatchedNewFindings(full, [finding("tooling.rules.probe", "/two/b.py", 2)], { fullPath: rel("/one"), newPath: rel("/two") }), 0);
  assert.equal(unmatchedNewFindings(full, [finding("tmp.x.tree.tooling.rules.probe", "/two/b.py", 2)], { fullPath: rel("/one"), newPath: rel("/two") }), 1, "a path-derived rule id that differs between the two worktrees");
  assert.equal(unmatchedNewFindings(full, [finding("tooling.rules.probe", "/elsewhere/b.py", 2)], { fullPath: rel("/one"), newPath: rel("/two") }), 1);
  const existing = [{ rule: "r", path: "/one/a.py", file: "a.py", line: 2, severity: "high" }, { rule: "r", path: "/one/new.py", file: "new.py", line: 1, severity: "high" }];
  assert.deepEqual(existingInAddedFiles(existing, ["new.py", "other.txt"]).map((entry) => entry.file), ["new.py"]);
  assert.deepEqual(existingInAddedFiles(existing, []), []);
});

test("the feature of the baseline: the active feature, else the last closed one, else none", () => {
  assert.equal(baselineFeatureId({ activeFeature: { id: "alpha-one" }, closedFeatures: [{ id: "beta-two" }] }), "alpha-one");
  assert.equal(baselineFeatureId({ activeFeature: null, closedFeatures: [{ id: "beta-two" }, { id: "gamma-three" }] }), "gamma-three");
  assert.equal(baselineFeatureId({ activeFeature: { id: "../x" } }), null);
  assert.equal(baselineFeatureId(null), null);
});

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
function commitAll(root, message) {
  git(root, "add", "-A");
  git(root, "commit", "-qm", message);
  return git(root, "rev-parse", "HEAD");
}
function makeRepo() {
  const root = mkdtempSync(join(tmpdir(), "semgrep-baseline-"));
  git(root, "init", "-q");
  git(root, "config", "user.name", "Baseline Fixture");
  git(root, "config", "user.email", "baseline-fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "remote", "add", "origin", "https://example.invalid/pipeline/baseline-fixture.git");
  return root;
}
const writeState = (root, state, tier = "project") => { mkdirSync(join(root, tier), { recursive: true }); writeFileSync(join(root, tier, "pipeline-state.json"), `${JSON.stringify(state)}\n`); };

test("the baseline is the start of the feature range, shared with the close's commit count, and refused when it cannot be read", () => {
  const root = makeRepo();
  try {
    writeFileSync(join(root, "a.txt"), "one\n");
    writeState(root, { activeFeature: { id: "probe-feature" } });
    const before = commitAll(root, "before the feature");
    mkdirSync(join(root, "specs", "probe-feature"), { recursive: true });
    writeFileSync(join(root, "specs", "probe-feature", "spec.md"), "# spec\n");
    commitAll(root, "feature start");
    writeFileSync(join(root, "a.txt"), "two\n");
    commitAll(root, "feature work");
    assert.equal(featureRangeBase({ rootDir: root, featureId: "probe-feature" }).base, before);
    assert.equal(featureRangeCommitSplit({ rootDir: root, featureId: "probe-feature" }).base, before, "the close count uses the same start");
    const resolved = resolveSemgrepBaseline({ rootDir: root });
    assert.equal(resolved.status, "applied");
    assert.equal(resolved.commit, before);
    assert.equal(resolved.featureId, "probe-feature");
    writeState(root, { activeFeature: null, closedFeatures: [] });
    assert.equal(resolveSemgrepBaseline({ rootDir: root }).code, "SEMGREP-BASELINE-NO-FEATURE");
    writeState(root, { activeFeature: { id: "other-feature" } });
    assert.equal(resolveSemgrepBaseline({ rootDir: root }).code, "SEMGREP-BASELINE-RANGE-UNREADABLE");
    rmSync(join(root, "project"), { recursive: true, force: true });
    assert.equal(resolveSemgrepBaseline({ rootDir: root }).code, "SEMGREP-BASELINE-STATE-UNREADABLE");
    const notAncestor = (args) => (args[0] === "merge-base" ? { status: 1, stdout: "" } : spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }));
    writeState(root, { activeFeature: { id: "probe-feature" } });
    assert.equal(resolveSemgrepBaseline({ rootDir: root, runGit: notAncestor }).code, "SEMGREP-BASELINE-NOT-ANCESTOR");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const semgrepAvailable = spawnSync("semgrep", ["--version"], { encoding: "utf8", shell: false, timeout: 60000 }).status === 0;

// C72 W3-SEC2 (C46): the v2 verdict decides the exit, so a scan that disables secrets and SCA stops on the missing required capabilities, whatever Semgrep found.
// The case below is about Semgrep's baseline, so the other required capabilities run clean fake scanners instead of being disabled (the real Semgrep still runs).
const FAKE_BIN = mkdtempSync(join(tmpdir(), "semgrep-baseline-bin-"));
after(() => { try { rmSync(FAKE_BIN, { recursive: true, force: true }); } catch { /* best effort */ } });
function fakeScanner(name, body) {
  const path = join(FAKE_BIN, process.platform === "win32" ? `${name}.cmd` : name);
  if (process.platform === "win32") { writeFileSync(join(FAKE_BIN, `${name}.mjs`), body); writeFileSync(path, `@echo off\r\nnode "${join(FAKE_BIN, `${name}.mjs`)}" %*\r\n`); } else { writeFileSync(path, `#!/usr/bin/env node\n${body}`); chmodSync(path, 0o755); }
  return path;
}
const FAKE_ENV = {
  PIPELINE_GITLEAKS_PATH: fakeScanner("gitleaks-clean", `import { writeFileSync } from "node:fs"; const a = process.argv.slice(2); if (a[0] === "version") { process.stdout.write("8.24.0\\n"); process.exit(0); } writeFileSync(a[a.indexOf("--report-path") + 1], "[]");\n`),
  PIPELINE_OSV_SCANNER_PATH: fakeScanner("osv-clean", `if (process.argv.includes("--version")) { process.stdout.write("osv-scanner version: 2.0.3\\n"); process.exit(0); }\nprocess.stdout.write(JSON.stringify({ results: [] }));\n`),
};
const trustFakesElseDefault = (path, ...rest) => (typeof path === "string" && path.startsWith(FAKE_BIN) ? { ok: true, path } : assessTrustedExecutablePath(path, ...rest));

test("the real chain: a new Semgrep finding blocks, a finding older than the feature is listed and does not block, no feature means all block", { skip: semgrepAvailable ? false : "semgrep is not installed" }, async () => {
  const root = makeRepo();
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n\nsecurity:\n  scanners:\n    gitleaks:\n      enabled: true\n    osv-scanner:\n      enabled: true\n    semgrep:\n      enabled: true\n      rules_dir: \"tooling/rules\"\n    license-check:\n      enabled: false\n");
    mkdirSync(join(root, "tooling", "rules"), { recursive: true });
    writeFileSync(join(root, "tooling", "rules", "probe.yml"), "rules:\n  - id: probe-eval\n    languages: [python]\n    severity: ERROR\n    message: eval call\n    pattern: eval(...)\n");
    writeFileSync(join(root, "legacy.py"), "def old(x):\n    return eval(x)\n");
    // The manifest sits at the legacy tier (.claude/), so the project authority names .claude/pipeline-state.json.
    writeState(root, { activeFeature: { id: "probe-feature" } }, ".claude");
    const base = commitAll(root, "legacy code");
    mkdirSync(join(root, "specs", "probe-feature"), { recursive: true });
    writeFileSync(join(root, "specs", "probe-feature", "spec.md"), "# spec\n");
    commitAll(root, "feature start");
    writeFileSync(join(root, "legacy.py"), "# moved by one line\ndef old(x):\n    return eval(x)\n");
    writeFileSync(join(root, "fresh.py"), "def new(y):\n    return eval(y)\n");
    commitAll(root, "feature work with a new finding");
    const scanOnce = async () => runSecurityScan({ rootDir: root, env: { ...process.env, ...FAKE_ENV }, timeoutMs: 120000, assessTrustedExecutablePath: trustFakesElseDefault, evidenceOutDir: join(root, "..", `${root.split(/[\\/]/u).at(-1)}-evidence`) });
    const semgrepEntry = (evidence) => evidence.scanners.find((s) => s.tool === "semgrep");

    let { evidence, exitCode } = await scanOnce();
    let record = evidence.execution.semgrepBaseline;
    assert.equal(semgrepEntry(evidence).status, "FINDINGS", JSON.stringify(semgrepEntry(evidence)));
    assert.equal(record.status, "applied", JSON.stringify(record));
    assert.equal(record.commit, base);
    assert.deepEqual(record.existing.map((entry) => `${entry.file}:${entry.line}`), ["legacy.py:3"]);
    assert.equal(record.newCount, 1);
    assert.equal(record.worktreeCleanup, "removed");
    assert.equal(exitCode, 2, "the new finding blocks");

    rmSync(join(root, "fresh.py"));
    commitAll(root, "remove the new finding");
    ({ evidence, exitCode } = await scanOnce());
    record = evidence.execution.semgrepBaseline;
    assert.equal(record.status, "applied");
    assert.equal(record.newCount, 0);
    assert.equal(record.existing.length, 1);
    assert.equal(evidence.findings.length, 1, "the older finding stays in the evidence");
    assert.equal(exitCode, 0, "an older finding is listed and does not block");

    writeState(root, { activeFeature: null, closedFeatures: [] }, ".claude");
    commitAll(root, "no feature named");
    ({ evidence, exitCode } = await scanOnce());
    assert.equal(evidence.execution.semgrepBaseline.code, "SEMGREP-BASELINE-NO-FEATURE");
    assert.equal(exitCode, 2, "without a baseline every blocking-severity finding blocks");

    assert.equal(git(root, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1, "no worktree is left behind");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(join(root, "..", `${root.split(/[\\/]/u).at(-1)}-evidence`), { recursive: true, force: true });
  }
});

// C28e (ADR-0094): the same chain with the plugin's shipped pack and its taint rules. One Java controller holds an older path-traversal finding
// that the feature moves down, and the feature adds an SSRF finding to the same file: exactly the new one blocks, and the two passes agree.
const JAVA_LEGACY = [
  "package demo;",
  "import java.nio.file.*;",
  "import org.springframework.web.bind.annotation.*;",
  "import org.springframework.web.client.RestTemplate;",
  "@RestController",
  "public class Files2 {",
  "  RestTemplate rest;",
  "  @GetMapping(\"/file\")",
  "  public byte[] read(@RequestParam String name) throws Exception {",
  "    return Files.readAllBytes(Paths.get(\"/srv/files\", name));",
  "  }",
];
test("the real chain with the shipped language pack: a feature-introduced taint finding blocks, the older one in the same file is listed", { skip: semgrepAvailable ? false : "semgrep is not installed" }, async () => {
  const root = makeRepo();
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n\ngates:\n  security:\n    mode: blocking\n    type: automated\n\nsecurity:\n  scanners:\n    gitleaks:\n      enabled: false\n    osv-scanner:\n      enabled: false\n    semgrep:\n      enabled: true\n    license-check:\n      enabled: false\n");
    mkdirSync(join(root, "src", "main", "java", "demo"), { recursive: true });
    const javaFile = join(root, "src", "main", "java", "demo", "Files2.java");
    writeFileSync(javaFile, `${[...JAVA_LEGACY, "}"].join("\n")}\n`);
    writeState(root, { activeFeature: { id: "probe-feature" } }, ".claude");
    const base = commitAll(root, "legacy controller");
    mkdirSync(join(root, "specs", "probe-feature"), { recursive: true });
    writeFileSync(join(root, "specs", "probe-feature", "spec.md"), "# spec\n");
    commitAll(root, "feature start");
    const feature = [
      ...JAVA_LEGACY.slice(0, 7),
      "  // the feature adds a proxy endpoint above the old one",
      "  @GetMapping(\"/fetch\")",
      "  public String fetch(@RequestParam(\"url\") String target) {",
      "    return rest.getForObject(target, String.class);",
      "  }",
      ...JAVA_LEGACY.slice(7),
      "}",
    ];
    writeFileSync(javaFile, `${feature.join("\n")}\n`);
    commitAll(root, "feature work with a new taint finding");
    const evidenceDir = join(root, "..", `${root.split(/[\\/]/u).at(-1)}-evidence`);
    const { evidence, exitCode } = await runSecurityScan({ rootDir: root, env: process.env, timeoutMs: 240000, evidenceOutDir: evidenceDir });
    const record = evidence.execution.semgrepBaseline;
    const semgrep = evidence.scanners.find((s) => s.tool === "semgrep");
    assert.equal(semgrep?.ruleSet?.source, "plugin-default", JSON.stringify(semgrep?.ruleSet));
    assert.equal(record.status, "applied", JSON.stringify(record));
    assert.equal(record.commit, base);
    assert.deepEqual(record.existing.map((entry) => `${entry.rule.split(".").at(-1)} ${entry.file}:${entry.line}`), ["pipeline-java-path-traversal src/main/java/demo/Files2.java:15"]);
    assert.equal(record.newCount, 1, JSON.stringify(record));
    assert.deepEqual(blockingFindings(evidence.findings, ["critical", "high"], record).map((f) => `${f.rule.split(".").at(-1)}:${f.line}`), ["pipeline-java-ssrf:11"]);
    assert.equal(exitCode, 2, "the new taint finding blocks");
    assert.equal(git(root, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1, "no worktree is left behind");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(join(root, "..", `${root.split(/[\\/]/u).at(-1)}-evidence`), { recursive: true, force: true });
  }
});
