#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertConsumerVerifyAdapter, CONSUMER_VERIFY_ADAPTER, CONSUMER_VERIFY_ADAPTER_PATH, prepareConsumerVerify } from "../../plugins/pipeline-core/lib/consumer-verify.mjs";

import {
  ALLOWLIST,
  candidateFromToken,
  candidatesInLine,
  checkRepository,
  LIMITATIONS,
  reachLines,
  ROOT_SEGMENTS,
  scopeExclusion,
} from "./check-reference-paths.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const FIXTURE_ROOT = join(REPO, "scratch", "check-reference-paths-fixture");
const CHECK = "harness/scripts/check-reference-paths.mjs";

/**
 * The two references the 2026-08-08 sweep missed, verbatim, as the files
 * carried them before they were corrected. They are the reason this check
 * exists, so they are pinned here rather than left to a one-off worktree
 * run: the worktree evidence proves the check WAS red once, this proves it
 * stays red for the same input forever.
 */
const MISSED_WORKFLOW_LINE = "        run: node trusted-gate/harness/scripts/security-scan.mjs --root candidate || true";
const MISSED_ENV_LINE = "# The security-scan adapters (harness/scripts/security-adapters/*.mjs) look";

/** The corrected form both files carry at HEAD. */
const FIXED_WORKFLOW_LINE = "        run: node trusted-gate/plugins/pipeline-core/scripts/security-scan.mjs --root candidate || true";
const FIXED_ENV_LINE = "# The security-scan adapters (plugins/pipeline-core/scripts/security-adapters/*.mjs) look";

const TRACKED_NOW = [
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks.mjs",
  "harness/scripts/check-doc-contracts.mjs",
];

function writeFixture(name, text) {
  writeFileSync(join(FIXTURE_ROOT, name), text, "utf8");
}

test.before(() => {
  mkdirSync(FIXTURE_ROOT, { recursive: true });
  writeFixture("live-good.yml", `${FIXED_WORKFLOW_LINE}\n`);
  writeFixture("live-bad.yml", `${MISSED_WORKFLOW_LINE}\n`);
  writeFixture("env-good.example", `${FIXED_ENV_LINE}\n`);
  writeFixture("env-bad.example", `${MISSED_ENV_LINE}\n`);
  writeFixture("allowlisted.md", "See `harness/scripts/retired-tool.mjs` for the historical shape.\n");
});

test.after(() => {
  rmSync(FIXTURE_ROOT, { recursive: true, force: true });
});

function run(scanPaths, extra = {}) {
  return checkRepository(FIXTURE_ROOT, { scanPaths, trackedPaths: TRACKED_NOW, allowlist: [], ...extra });
}

test("a reference to a tracked path passes", () => {
  const { findings, stats } = run(["live-good.yml", "env-good.example"]);
  assert.deepEqual(findings, []);
  assert.equal(stats.filesScanned, 2);
  assert.equal(stats.referencesResolved, 2);
});

test("a reference to a missing path fails", () => {
  const { findings } = run(["live-bad.yml"]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0], 'live-bad.yml:1: references "harness/scripts/security-scan.mjs", which is not a tracked file');
});

test("a glob reference matching no tracked file fails, and one that matches passes", () => {
  assert.equal(run(["env-bad.example"]).findings.length, 1);
  assert.deepEqual(run(["env-good.example"]).findings, []);
});

test("both references the real sweep missed are found together (REFCHECK-1 regression)", () => {
  const { findings } = run(["live-bad.yml", "env-bad.example"]);
  assert.equal(findings.length, 2);
  assert.ok(findings.some((item) => item.includes("harness/scripts/security-scan.mjs")));
  assert.ok(findings.some((item) => item.includes("harness/scripts/security-adapters/*.mjs")));
});

test("an allowlisted exception passes", () => {
  const { findings } = run(["allowlisted.md"], {
    allowlist: [
      {
        file: "allowlisted.md",
        match: "harness/scripts/retired-tool.mjs",
        reason: "fixture: a reference that is right as written",
      },
    ],
  });
  assert.deepEqual(findings, []);
});

test("an allowlist entry that matches nothing is itself a finding, so a stale exception cannot rot in place", () => {
  const { findings } = run(["live-good.yml"], {
    allowlist: [{ file: "live-good.yml", match: "harness/scripts/gone.mjs", reason: "fixture: stale entry" }],
  });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /never matched anything -- remove it$/u);
});

test("the shipped ALLOWLIST has no unused entries against the real repository", () => {
  const { findings } = checkRepository(REPO);
  assert.deepEqual(
    findings.filter((item) => item.startsWith("allowlist:")),
    [],
  );
  for (const entry of ALLOWLIST) {
    assert.equal(typeof entry.file, "string");
    assert.equal(typeof entry.match, "string");
    assert.ok((entry.reason ?? "").length >= 20, "every allowlist entry states why the reference is right as written");
  }
});

test("consumer adapter exceptions bind the actual generated artifact and exactly five live surfaces", () => {
  const entries = ALLOWLIST.filter(({ match }) => match === CONSUMER_VERIFY_ADAPTER_PATH);
  // C67C-S3 added the third surface: the Critic carry names the adapter it admits (pinned equal in critic-evidence-carry.test.mjs).
  // C68B added the fourth and fifth (C68 D12 introduced both references, landed in the integration base ee4fedbdc of the C68 chain): lib/onboarding-scaffold-paths.mjs names the path the onboarding
  // writes and the stage-0 commit check exempts (dependency-free by design, pinned equal in commit-msg-hook-install.test.mjs), and the kickoff reference
  // documents the scaffold set a first commit carries. Both name the consumer-relative path of a file the consuming project gets, not an author-repository script.
  assert.deepEqual(entries.map(({ file }) => file).sort(), ["docs/usage.md", "plugins/pipeline-core/lib/consumer-verify.mjs", "plugins/pipeline-core/lib/critic-evidence-carry.mjs", "plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs", "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"]);
  const consumer = mkdtempSync(join(FIXTURE_ROOT, "consumer-"));
  try {
    assert.deepEqual(prepareConsumerVerify({ rootDir: consumer }), { status: "prepared", path: CONSUMER_VERIFY_ADAPTER_PATH });
    assert.equal(assertConsumerVerifyAdapter(consumer), join(consumer, CONSUMER_VERIFY_ADAPTER_PATH));
    assert.equal(readFileSync(join(consumer, CONSUMER_VERIFY_ADAPTER_PATH), "utf8"), CONSUMER_VERIFY_ADAPTER);
    const surfaces = entries.map(({ file }) => file);
    // C68B: kickoff-design.md also names real tracked scripts, so the surfaces are scanned against the repository's real tracked list (the consumer
    // adapter itself is not in it, so the allowlist entries stay the only reason these surfaces pass).
    const tracked = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).stdout.split("\0").filter(Boolean);
    assert.equal(tracked.includes(CONSUMER_VERIFY_ADAPTER_PATH), false, "the consumer adapter is not an author-repository file");
    const result = checkRepository(REPO, { scanPaths: surfaces, trackedPaths: tracked, allowlist: entries });
    assert.deepEqual(result.findings, []);
    const missing = checkRepository(FIXTURE_ROOT, { scanPaths: ["docs/unrelated.md"], trackedPaths: [],
      allowlist: entries, readText: () => `See ${CONSUMER_VERIFY_ADAPTER_PATH}` });
    assert.ok(missing.findings.some((finding) => finding.startsWith("docs/unrelated.md:1: references")), "the consumer path is not globally exempt");
    assert.equal(missing.findings.filter((finding) => finding.startsWith("allowlist:")).length, 5, "every absent surface still expires as a stale entry");
    const wrongTarget = checkRepository(FIXTURE_ROOT, { scanPaths: ["docs/usage.md"], trackedPaths: [],
      allowlist: entries, readText: () => "See project/missing-verify.mjs" });
    assert.ok(wrongTarget.findings.some((finding) => finding.includes('references "project/missing-verify.mjs"')));
  } finally { rmSync(consumer, { recursive: true, force: true }); }
});

test("a checkout prefix is dropped but a URL host is not treated as one", () => {
  assert.equal(candidateFromToken("trusted-gate/harness/scripts/x.mjs"), "harness/scripts/x.mjs");
  assert.equal(candidateFromToken("//github.com/org/repo/blob/main/harness/scripts/x.mjs"), null);
  assert.equal(candidateFromToken("harness/../plugins/x.mjs"), null);
  assert.equal(candidateFromToken("scripts/x.mjs"), null);
  assert.equal(candidateFromToken("myharness/scripts/x.mjs"), null);
  assert.deepEqual(candidatesInLine("see harness/a.mjs and plugins/b.sh and nothing.txt"), ["harness/a.mjs", "plugins/b.sh"]);
});

test("record surfaces and test suites are out of scope, and the output says so", () => {
  assert.equal(scopeExclusion("specs/sprint-nova-epic/plans/nova-a.md"), "record");
  assert.equal(scopeExclusion("backlog/items/x.md"), "record");
  assert.equal(scopeExclusion("evidence/x.json"), "record");
  assert.equal(scopeExclusion("docs/state.md"), "record");
  assert.equal(scopeExclusion("plugins/pipeline-core/lib/security-evidence-v1-migration-fixture.test.mjs"), "test-suite");
  assert.equal(scopeExclusion("docs/operating-model.md"), null);
  const reach = reachLines(checkRepository(REPO).stats).join("\n");
  assert.match(reach, /record file\(s\)/u);
  assert.match(reach, /test suite\(s\)/u);
  for (const limitation of LIMITATIONS) assert.ok(reach.includes(limitation), `reach output omits: ${limitation}`);
});

test("ROOT_SEGMENTS excludes the two segments that would produce false positives", () => {
  assert.ok(!ROOT_SEGMENTS.includes("scripts"));
  assert.ok(!ROOT_SEGMENTS.includes(".claude"));
  for (const segment of ["harness", "plugins", ".github", "docs", "templates"]) {
    assert.ok(ROOT_SEGMENTS.includes(segment), `missing root segment ${segment}`);
  }
});

test("the result does not depend on the process working directory", () => {
  const original = process.cwd();
  try {
    process.chdir(REPO);
    const fromRepo = checkRepository(REPO);
    process.chdir(FIXTURE_ROOT);
    const fromElsewhere = checkRepository(REPO);
    assert.deepEqual(fromElsewhere.findings, fromRepo.findings);
    assert.deepEqual(fromElsewhere.stats, fromRepo.stats);
  } finally {
    process.chdir(original);
  }
});

test("the real repository passes, and the CLI writes its own machine report", () => {
  const outDir = mkdtempSync(join(tmpdir(), "refcheck-"));
  try {
    const reportPath = join(outDir, "report.json");
    const result = spawnSync(process.execPath, [join(REPO, CHECK), "--report", reportPath], { cwd: outDir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(report.result, "passed");
    assert.equal(report.exitCode, 0);
    assert.deepEqual(report.findings, []);
    assert.ok(report.stats.filesScanned > 0);
    assert.ok(report.reach.some((line) => line.startsWith("reach: NOT detected")));
    assert.match(result.stdout, /Reference-path check passed/u);
    assert.match(result.stdout, /REFERENCE-PATH reach: scanned/u);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

process.stdout.write("check-reference-paths: fixture, scope, allowlist and repository checks passed\n");
