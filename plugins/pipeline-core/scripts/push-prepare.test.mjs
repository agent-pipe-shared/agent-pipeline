#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Regression suite for `push-prepare.mjs` (NVA-PUSH-PREPARE).
 *
 * Fixtures live under temporary directories (`scratch/push-prepare-*`), never
 * against the real repository state: every precondition check takes injected
 * dependencies (`gitStatus`, `gitHead`, `readFile`, `exists`,
 * `readCriticalHumanProofPolicy`, `parseHumanArgs`, `readState`, ...), so a
 * fixture never has to be a real Git working tree with real evidence files.
 *
 * The one exception, by design, is the D3 hash-equality test at the bottom:
 * it runs `preparePushSubject()` against THIS repository's real HEAD and
 * separately spawns the real `pipeline-state.mjs prepare-push-subject` CLI as
 * a subprocess, and asserts the two `subjectSha256` values are identical --
 * proving the reuse this script's header comment promises, not merely
 * asserting it by construction. It is read-only and does not pin an exact
 * digest (HEAD is mutable), only equality between the two routes.
 *
 * Run: node --test plugins/pipeline-core/scripts/push-prepare.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as pushPrepareModule from "./push-prepare.mjs";

import {
  checkCriticalHumanProofPolicy,
  checkEvidenceFreshness,
  checkPushThreatModel,
  checkWorkingTreeClean,
  criticalArtifactPaths,
  exportGovernedQueueHandover,
  foldPendingPushApprovalWrite,
  isSecurityGateActive,
  parseArgs,
  PIPELINE_STATE_SCRIPT_PATH,
  preparePushSubject,
  printReport,
  pushPrepareReport,
  resolveEvidenceProjectDir,
  resolveFeatureContext,
  resolveVerifyRemedy,
  resolveVerifyRemedyPlan,
} from "./push-prepare.mjs";
import * as pushSupport from "./push-prepare-cli-support.mjs";
import { hasSealedMiniLowRiskClose } from "./push-prepare-cli-support.mjs";
import { authorizeRecordedPush } from "../lib/critical-action-authorization.mjs";
import { sliceQueueLocation, writeWorkingQueue } from "../lib/slice-queue-location.mjs";
import { resolvePoKeyDirectory } from "./po-human-approval.mjs";
import { run as runPipelineState } from "./pipeline-state.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { planVerifySelection } from "../lib/verify-selection.mjs";
import { classifyDirtyTree } from "../lib/pipeline-owned-files.mjs";
import { commitPipelineOwned } from "./commit-pipeline-owned.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SCRATCH = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH, { recursive: true });
const FIXTURE_DIR = mkdtempSync(join(SCRATCH, "push-prepare-"));
after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));

const HEAD = "1a757618133eb27b62f1e427b2fb55895da42d85";
const pushVerifyEvidence = (commit = HEAD) => ({
  schema: "pipeline.verify-evidence.v0",
  exitCode: 0,
  commit,
  selection: planVerifySelection({ mode: "push", baseCommit: "base", candidateCommit: commit, changedPaths: ["src/a.mjs"], registeredSuiteIds: ["a"], policy: { schema: "pipeline.verify-selection.v1", baseline: [], areas: [{ id: "source", paths: ["src/**"], suites: ["a"] }] } }),
});

// ---------------------------------------------------------------------------
// parseArgs
// ---------------------------------------------------------------------------

test("parseArgs: accepts a well-formed --by/--remote/--destination", () => {
  const parsed = parseArgs(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"]);
  assert.deepEqual(parsed, { by: "tester", remote: "origin", destination: "refs/heads/main" });
});

test("checkWorkingTreeClean: accepts the WSL EPERM-after-status-zero shape, but not a non-zero or missing status", () => {
  const eperm = Object.assign(new Error("sandbox transport completed late"), { code: "EPERM" });
  const accepted = checkWorkingTreeClean(FIXTURE_DIR, {
    spawn: () => ({ status: 0, stdout: "", error: eperm }),
  });
  assert.equal(accepted.ok, true);

  for (const result of [{ status: 1, stdout: "" }, { stdout: "" }]) {
    const rejected = checkWorkingTreeClean(FIXTURE_DIR, { spawn: () => result });
    assert.equal(rejected.ok, false);
  }
});

test("C21F parseArgs: --close beside the push flags says to run it alone, in any position", () => {
  for (const argv of [["--close", "--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main", "--close"]]) {
    assert.match(parseArgs(argv).error, /--close takes no other flag/u);
  }
});

test("C21F: every flag the push flow document shows for a Pipeline script is one that script reads", () => {
  const scripts = new URL("./", import.meta.url);
  const scriptsDir = fileURLToPath(scripts);
  const document = readFileSync(new URL("../docs/push-release-flow.md", import.meta.url), "utf8");
  const missing = [];
  let checked = 0;
  for (const [, script, rest] of document.matchAll(/([a-z][a-z0-9-]*\.mjs)\b([^`\n]*)/gu)) {
    const target = new URL(script, scripts);
    if (!existsSync(target)) continue;
    const stem = script.slice(0, -".mjs".length);
    const partRe = new RegExp(`^${stem}-(?:c34|part|support|cli-support)(?:-\\d+)?\\.mjs$`, "u");
    const primary = readFileSync(target, "utf8");
    const siblings = readdirSync(scriptsDir).filter((n) => partRe.test(n)).sort().map((n) => readFileSync(join(scriptsDir, n), "utf8"));
    const source = [primary, ...siblings].join("\n");
    for (const flag of rest.split(/[a-z][a-z0-9-]*\.mjs\b/u)[0].match(/--[a-z][a-z0-9-]*/gu) ?? []) {
      const name = flag.slice(2);
      checked += 1;
      if (![flag, `flags.${name}`, `flags["${name}"]`, `"${name}"`, `${name}:`, `values.${name}`, `values["${name}"]`].some((form) => source.includes(form))) missing.push(`${script} ${flag}`);
    }
  }
  assert.ok(checked > 10, `only ${checked} documented flags were found`);
  assert.deepEqual([...new Set(missing)], []);
});

test("parseArgs: refuses a missing --by", () => {
  const parsed = parseArgs(["--remote", "origin", "--destination", "refs/heads/main"]);
  assert.ok(parsed.error);
});

test("parseArgs: refuses an unsafe --remote", () => {
  const parsed = parseArgs(["--by", "tester", "--remote", "o r i g i n", "--destination", "refs/heads/main"]);
  assert.ok(parsed.error);
});

test("parseArgs: refuses a --destination that is not refs/heads/*", () => {
  const parsed = parseArgs(["--by", "tester", "--remote", "origin", "--destination", "refs/tags/v1"]);
  assert.ok(parsed.error);
});

// ---------------------------------------------------------------------------
// D2 -- each precondition, met and unmet, each unmet result carrying a remedy
// ---------------------------------------------------------------------------

test("checkWorkingTreeClean: met -> ok, unmet -> ok:false with remedy", () => {
  assert.equal(checkWorkingTreeClean(FIXTURE_DIR, { gitStatus: () => "" }).ok, true);
  const dirty = checkWorkingTreeClean(FIXTURE_DIR, { gitStatus: () => " M some/file.mjs\n" });
  assert.equal(dirty.ok, false);
  assert.ok(dirty.remedy);
});

test("checkWorkingTreeClean: git failure -> ok:false with remedy", () => {
  const result = checkWorkingTreeClean(FIXTURE_DIR, { gitStatus: () => null });
  assert.equal(result.ok, false);
  assert.ok(result.remedy);
});

test("checkEvidenceFreshness: missing file -> ok:false with remedy", () => {
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, HEAD, {
    readFile: () => { throw new Error("ENOENT"); },
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /missing or unreadable/);
  assert.ok(result.remedy);
});

test("checkEvidenceFreshness: non-zero exitCode -> ok:false with remedy", () => {
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, HEAD, {
    readFile: () => JSON.stringify({ exitCode: 2, commit: HEAD }),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /exitCode/);
  assert.ok(result.remedy);
});

test("checkEvidenceFreshness: stale commit -> ok:false with remedy", () => {
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, HEAD, {
    readFile: () => JSON.stringify({ exitCode: 0, commit: "deadbeef" }),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /stale/);
  assert.ok(result.remedy);
});

test("checkEvidenceFreshness: exitCode 0 and matching commit -> ok:true", () => {
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, HEAD, {
    readFile: () => JSON.stringify(pushVerifyEvidence()),
  });
  assert.equal(result.ok, true);
});

test("checkEvidenceFreshness: stale commit with valid promotion envelope -> ok:true", () => {
  const releaseEvidence = {
    schema: "pipeline.verify-evidence.v0",
    exitCode: 0,
    commit: "commit-S",
    selection: planVerifySelection({
      mode: "release",
      candidateCommit: "commit-S",
      changedPaths: ["src/a.mjs"],
      registeredSuiteIds: ["a"],
      policy: { schema: "pipeline.verify-selection.v1", baseline: [], areas: [{ id: "source", paths: ["src/**"], suites: ["a"] }] },
    }),
  };
  const mockEnvelope = {
    schema: "pipeline.release-promotion-envelope.v2",
    source: { commit: "commit-S", tree: "tree-S" },
    record: { commit: "commit-R", tree: "tree-R" },
  };
  let receivedVerifyEvidence = null;
  let receivedSecurityEvidence = null;
  const mockValidate = (_envelope, options) => {
    receivedVerifyEvidence = options.verifyEvidence;
    receivedSecurityEvidence = options.securityEvidence;
    return { ok: true, sourceCommit: "commit-S", recordCommit: "commit-R" };
  };
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, "commit-R", {
    readFile: (path) => JSON.stringify(String(path).endsWith("security-latest.json")
      ? { schema: "pipeline.security-evidence.v1", exitCode: 0, candidate: { status: "clean", commit: "commit-S", tree: "tree-S" } }
      : releaseEvidence),
    promotionEnvelope: mockEnvelope,
    validateReleasePromotionEnvelope: mockValidate,
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /promoted from commit-S/);
  assert.deepEqual(receivedVerifyEvidence, releaseEvidence);
  assert.equal(receivedSecurityEvidence.path, "evidence/security-latest.json");
  assert.equal(receivedSecurityEvidence.data.candidate.commit, "commit-S");
  assert.equal(typeof receivedSecurityEvidence.raw, "string");
});

test("checkEvidenceFreshness: Security promotion reads and binds canonical Verify evidence", () => {
  const releaseEvidence = { exitCode: 0, commit: "commit-S", selection: planVerifySelection({ mode: "release", candidateCommit: "commit-S", registeredSuiteIds: ["a"], policy: { schema: "pipeline.verify-selection.v1", baseline: [], areas: [{ id: "source", paths: ["src/**"], suites: ["a"] }] }, changedPaths: ["src/a.mjs"] }) };
  let receivedVerifyEvidence = null;
  let receivedSecurityEvidence = null;
  const result = checkEvidenceFreshness("security-evidence", "evidence/security-latest.json", FIXTURE_DIR, "commit-R", {
    readFile: (path) => JSON.stringify(String(path).endsWith("verify-latest.json") ? releaseEvidence : { exitCode: 0, commit: "commit-S" }),
    promotionEnvelope: { schema: "pipeline.release-promotion-envelope.v2" },
    validateReleasePromotionEnvelope: (_envelope, options) => {
      receivedVerifyEvidence = options.verifyEvidence;
      receivedSecurityEvidence = options.securityEvidence;
      return { ok: true, sourceCommit: "commit-S", recordCommit: "commit-R" };
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(receivedVerifyEvidence, releaseEvidence);
  assert.equal(receivedSecurityEvidence.path, "evidence/security-latest.json");
  assert.equal(receivedSecurityEvidence.data.commit, "commit-S");
  assert.equal(typeof receivedSecurityEvidence.raw, "string");
});

test("checkEvidenceFreshness: stale commit with invalid promotion envelope -> ok:false", () => {
  const mockEnvelope = { schema: "pipeline.release-promotion-envelope.v2" };
  const mockValidate = () => ({ ok: false, reason: "reverse-inclusion-forbidden" });
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, "commit-R", {
    readFile: () => JSON.stringify({ exitCode: 0, commit: "commit-S" }),
    promotionEnvelope: mockEnvelope,
    validateReleasePromotionEnvelope: mockValidate,
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /stale/);
});

// C66-TJ2 (ADR-0122 Decision 2): the product-set carry of a Verify record, with its stored provenance, as push-prepare prints it.
test("checkEvidenceFreshness (TJ2): a product-set carry names its provenance and keeps the evidence-only wording for the old carry", () => {
  const provenance = { verifiedCommit: "a".repeat(40), verifiedTree: "b".repeat(40), followerCommit: "c".repeat(40), productSetSha256: "d".repeat(64) };
  const run = (decision) => checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, "c".repeat(40), {
    readFile: () => JSON.stringify(pushVerifyEvidence("a".repeat(40))),
    promotionEnvelope: null,
    validateReleasePromotionEnvelope: () => ({ ok: false, reason: "none" }),
    evidenceCarriedForward: () => decision,
  });
  const productSet = run({ carried: true, reason: "PRODUCT-SET-IDENTICAL", passedOverCommits: ["c".repeat(40)], provenance });
  assert.equal(productSet.ok, true);
  assert.match(productSet.message, /via product-set carry-forward/u);
  assert.match(productSet.message, new RegExp(`provenance ${JSON.stringify(provenance).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}`, "u"));
  assert.deepEqual(productSet.provenance, provenance);
  const evidenceOnly = run({ carried: true, reason: "EVIDENCE-ONLY", passedOverCommits: ["c".repeat(40)] });
  assert.equal(evidenceOnly.ok, true);
  assert.match(evidenceOnly.message, /via evidence-only carry-forward/u);
  assert.equal(evidenceOnly.provenance, undefined);
  assert.doesNotMatch(evidenceOnly.message, /provenance/u);
});

test("checkEvidenceFreshness (TJ2): against a real repository a declared productPaths carries a docs follower; undeclared and malformed do not", () => {
  const repo = mkdtempSync(join(SCRATCH, "push-prepare-tj2-"));
  const git = (...args) => spawnSync("git", ["-C", repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).stdout.trim();
  const commitFiles = (files, message) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), content);
    }
    git("add", "--all");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  try {
    git("init", "-q");
    const check = (base, head) => checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", repo, head, {
      readFile: () => JSON.stringify(pushVerifyEvidence(base)),
      promotionEnvelope: null,
      validateReleasePromotionEnvelope: () => ({ ok: false, reason: "none" }),
    });
    const calibration = (productPaths) => `${JSON.stringify({ project: "fixture", productPaths })}\n`;
    const base = commitFiles({ "project/pipeline.json": calibration(["src/"]), "src/a.mjs": "a\n", "docs/state.md": "s\n" }, "base");
    const head = commitFiles({ "docs/state.md": "handover\n" }, "handover");
    const carried = check(base, head);
    assert.equal(carried.ok, true, carried.message);
    assert.match(carried.message, /via product-set carry-forward/u);
    assert.equal(carried.provenance.verifiedCommit, base);
    assert.equal(carried.provenance.followerCommit, head);
    assert.equal(carried.provenance.verifiedTree, git("rev-parse", `${base}^{tree}`));
    assert.match(carried.provenance.productSetSha256, /^[0-9a-f]{64}$/u);
    const changed = commitFiles({ "src/a.mjs": "b\n" }, "product change");
    const refused = check(base, changed);
    assert.equal(refused.ok, false);
    assert.match(refused.message, /stale/u);
    const malformedBase = commitFiles({ "project/pipeline.json": calibration("src/*") }, "malformed key");
    // C72b C1, restated in place: this follower used to be a docs/ change, which a malformed key could not carry. Documentation-only followers are now carried by their own class
    // whatever the key says (see the C72b-C1 cases below), so the malformed key is pinned with a follower that changes code: it still is not rescued and still names the ignored key.
    const malformedHead = commitFiles({ "src/a.mjs": "again\n" }, "code after malformed key");
    const malformed = check(malformedBase, malformedHead);
    assert.equal(malformed.ok, false);
    assert.match(malformed.message, /productPaths ignored: PRODUCT-PATHS-NOT-ARRAY/u);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("resolveEvidenceProjectDir: linked worktree reads Verify evidence from its primary checkout", () => {
  const primary = mkdtempSync(join(SCRATCH, "push-prepare-primary-"));
  const common = join(primary, ".git");
  mkdirSync(common);
  const linked = join(primary, "linked");
  mkdirSync(linked);
  try {
    assert.equal(resolveEvidenceProjectDir(linked, { gitCommonDir: () => common }), primary);
  } finally {
    rmSync(primary, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// NVA-PP-FIX D1/D2 -- resolveVerifyRemedy reads the project's OWN calibrated
// verify command, never a hardcoded source-only path (AC-11).
// ---------------------------------------------------------------------------

test("resolveVerifyRemedy (D1): resolves from the project's own calibration verify key", () => {
  const remedy = resolveVerifyRemedy(FIXTURE_DIR, "evidence/verify-latest.json", {
    resolveAuthorityArtifactPath: () => ({ exists: true, path: "/fixture/.claude/pipeline.json" }),
    readFile: () => JSON.stringify({ verify: "node custom/verify.mjs" }),
  });
  assert.match(remedy, /verify-evidence-producer\.mjs.*--prepare/u);
  assert.doesNotMatch(remedy, /node custom\/verify/u);
  assert.match(remedy, /never pushed has none: do not guess one[\s\S]*pushEvidence field/u);
  assert.match(resolveVerifyRemedyPlan(FIXTURE_DIR, "evidence/security-latest.json", {}).reason, /security-scan\.mjs.*--root/u, "C23: the security remedy names the command");
  // N24/C107-M4: the Critic-bound route is named (push mode refuses the carry input) and states in-place overwrite without shell mv/rm.
  assert.match(remedy, /VEP-CRITIC-CARRY-INPUT/u);
  assert.match(remedy, /--mode release/u);
  assert.match(remedy, /verify-evidence-producer\.mjs overwrites evidence\/verify-latest\.json in place; do not mv or rm it via shell\./u);
  const plan = resolveVerifyRemedyPlan(FIXTURE_DIR, "evidence/verify-latest.json", { verifyBase: "origin/main" });
  assert.deepEqual(plan.produce.argv.slice(-6), ["--mode", "push", "--base", "origin/main", "--out", "evidence/verify-latest.json"]);
  assert.equal(plan.produce.executableNow, true);
  assert.equal(plan.prepare.argv[0], fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url)));
});

test("resolveVerifyRemedy (D2): no calibration resolves -> honest degradation, never a source-only path", () => {
  const remedy = resolveVerifyRemedy(FIXTURE_DIR, "evidence/verify-latest.json", {
    resolveAuthorityArtifactPath: () => ({ exists: false }),
  });
  assert.match(remedy, /No verified base is known here/);
  assert.doesNotMatch(remedy, /harness\//);
});

test("resolveVerifyRemedy (D2): calibration present but no verify key -> honest degradation", () => {
  const remedy = resolveVerifyRemedy(FIXTURE_DIR, "evidence/verify-latest.json", {
    resolveAuthorityArtifactPath: () => ({ exists: true, path: "/fixture/.claude/pipeline.json" }),
    readFile: () => JSON.stringify({ project: "consumer-project" }),
  });
  assert.match(remedy, /No verified base is known here/);
  assert.doesNotMatch(remedy, /harness\//);
});

test("resolveVerifyRemedy (D2): unreadable calibration -> honest degradation, never invents a command", () => {
  const remedy = resolveVerifyRemedy(FIXTURE_DIR, "evidence/verify-latest.json", {
    resolveAuthorityArtifactPath: () => ({ exists: true, path: "/fixture/.claude/pipeline.json" }),
    readFile: () => { throw new Error("ENOENT"); },
  });
  assert.match(remedy, /No verified base is known here/);
  assert.doesNotMatch(remedy, /harness\//);
});

test("checkEvidenceFreshness (D1): remedy comes from the injected calibration resolver, not a hardcoded path", () => {
  const result = checkEvidenceFreshness("verify-evidence", "evidence/verify-latest.json", FIXTURE_DIR, HEAD, {
    readFile: (path) => {
      if (String(path).endsWith("verify-latest.json")) throw new Error("ENOENT");
      return JSON.stringify({ verify: "node custom/verify.mjs" });
    },
    resolveAuthorityArtifactPath: () => ({ exists: true, path: "/fixture/.claude/pipeline.json" }),
  });
  assert.equal(result.ok, false);
  assert.match(result.remedy, /verify-evidence-producer\.mjs.*--prepare/u);
  assert.doesNotMatch(result.remedy, /node custom\/verify/u);
});

test("C107-M4: resolveVerifyRemedy omits --prepare when consumer verify-adapter already exists on disk while preserving remedyPlan", () => {
  for (const adapterRel of [".agent-pipeline/verify-adapter.mjs", "project/verify-adapter.mjs"]) {
    const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-adapter-"));
    try {
      mkdirSync(dirname(join(repoDir, adapterRel)), { recursive: true });
      writeFileSync(join(repoDir, adapterRel), "export default {};\n");
      const remedy = resolveVerifyRemedy(repoDir, "evidence/verify-latest.json", { verifyBase: "origin/main" });
      assert.doesNotMatch(remedy, /--prepare/u, `${adapterRel}: must omit --prepare when adapter exists`);
      assert.doesNotMatch(remedy, /Review and commit the generated consumer adapter/u, `${adapterRel}: must omit adapter-gen prerequisite`);
      assert.match(remedy, /--mode push/u);
      assert.match(remedy, /overwrites evidence\/verify-latest\.json in place; do not mv or rm it via shell\./u);
      const plan = resolveVerifyRemedyPlan(repoDir, "evidence/verify-latest.json", { verifyBase: "origin/main" });
      assert.equal(plan.kind, "verify-evidence-repair");
      assert.equal(plan.prepare.argv.at(-1), "--prepare");
      assert.equal(plan.produce.executableNow, true);
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  }
});

test("C107-M4: checkEvidenceFreshness treats verify-evidence-bound as a Verify check (runs carry-forward and boundary validation)", () => {
  const baseCommit = "a".repeat(40);
  const headCommit = "b".repeat(40);
  let carryCall = null;
  const carried = checkEvidenceFreshness("verify-evidence-bound", "evidence/verify-latest.json", FIXTURE_DIR, headCommit, {
    readFile: () => JSON.stringify(pushVerifyEvidence(baseCommit)),
    promotionEnvelope: null,
    evidenceCarriedForward: (opts) => {
      carryCall = opts;
      return { carried: true, reason: "DOCS-ONLY", passedOverCommits: [headCommit] };
    },
  });
  assert.equal(carried.ok, true, carried.message);
  assert.equal(carryCall?.kind, "verify", "verify-evidence-bound must query evidenceCarriedForward with kind=verify");
  assert.match(carried.message, /docs-only carry-forward/u);

  const missingSelection = checkEvidenceFreshness("verify-evidence-bound", "evidence/verify-latest.json", FIXTURE_DIR, headCommit, {
    readFile: () => JSON.stringify({ exitCode: 0, commit: headCommit }),
  });
  assert.equal(missingSelection.ok, false);
  assert.equal(missingSelection.code, "EF-NOT-PUSH-BOUNDARY");
});

test("checkPushThreatModel: absent -> ok:false with materialize remedy; present -> ok:true", () => {
  const missing = checkPushThreatModel(FIXTURE_DIR, { exists: () => false });
  assert.equal(missing.ok, false);
  assert.match(missing.remedy, /materialize-push-threat-model/);
  const present = checkPushThreatModel(FIXTURE_DIR, { exists: () => true });
  assert.equal(present.ok, true);
});

test("checkCriticalHumanProofPolicy: unrestricted posture (no trust anchors) -> ok:true", () => {
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
    parseHumanArgs: () => ({ directory: FIXTURE_DIR }),
    exists: () => false,
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /unrestricted/);
});

test("checkCriticalHumanProofPolicy: pinned set, local key IS a member -> ok:true", () => {
  const anchor = { keyReference: "local-po-key", publicKeySha256: "a".repeat(64) };
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [anchor] }),
    parseHumanArgs: () => ({ directory: FIXTURE_DIR }),
    exists: () => true,
    readFile: () => JSON.stringify({ ...anchor, humanName: "Test Human" }),
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /IS a member/);
});

test("checkCriticalHumanProofPolicy: pinned set, local key is NOT a member -> ok:false with remedy", () => {
  const anchor = { keyReference: "local-po-key", publicKeySha256: "a".repeat(64) };
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [anchor] }),
    parseHumanArgs: () => ({ directory: FIXTURE_DIR }),
    exists: () => true,
    readFile: () => JSON.stringify({ keyReference: "other-key", publicKeySha256: "b".repeat(64), humanName: "Someone Else" }),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /NOT a member/);
  assert.ok(result.remedy);
});

test("checkCriticalHumanProofPolicy: pinned set, directory unresolved -> ok:false with setup remedy", () => {
  const anchor = { keyReference: "local-po-key", publicKeySha256: "a".repeat(64) };
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [anchor] }),
    parseHumanArgs: () => ({ error: "approval directory is required" }),
  });
  assert.equal(result.ok, false);
  assert.ok(result.remedy);
});

test("checkCriticalHumanProofPolicy: unreadable policy file -> ok:false", () => {
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: false, code: "CRITICAL-PROOF-POLICY-UNREADABLE" }),
  });
  assert.equal(result.ok, false);
  assert.ok(result.remedy);
});

// ---------------------------------------------------------------------------
// NVA-N-PUSHDIAG (b) -- a v1/v2 document with NO trustAnchor must read as
// "route unavailable" here, exactly as `trustAnchorsFor()`
// (../lib/critical-action-authorization.mjs) already reads it -- never as the
// v3-empty-set "unrestricted" posture. This was the two-readers disagreement:
// this reader used to fold "no set concept at all" and "explicit empty v3 set"
// into the same `[]` and report green for both.
//
// NARROWED (NVA-CF-TOFUAGREE, following NVA-CF-TOFUFIX's already-landed narrowing of
// `trustAnchorsFor()`'s own open-verification window): the anchor-less case no longer reads
// as an unconditional ok:true either -- `checkCriticalHumanProofPolicy()` now independently
// resolves this machine's own registered operator key (`resolveLocalOperatorKeyAnchor()`,
// `../lib/machine-plane.mjs`) and reports ok:true only when it resolves. `machinePlaneFixture()`
// mirrors `critical-action-authorization.test.mjs`'s own fixture of the identical name: a real
// temp home directory with a real `.agent-pipeline/machine.json` pointing at a real
// `trust-policy.json`. `noMachineKeyFixture()` is its negative counterpart -- a temp home with
// no `.agent-pipeline/` at all, so `readMachinePlane()` reports "absent" deterministically,
// independent of whatever the real machine actually has configured.
// ---------------------------------------------------------------------------

function machinePlaneFixture(overrides = {}) {
  const home = mkdtempSync(join(SCRATCH, "push-prepare-machine-home-"));
  after(() => rmSync(home, { recursive: true, force: true }));
  const keyDirectory = mkdtempSync(join(SCRATCH, "push-prepare-po-key-dir-"));
  after(() => rmSync(keyDirectory, { recursive: true, force: true }));
  writeFileSync(join(keyDirectory, "trust-policy.json"), JSON.stringify({
    keyReference: overrides.keyReference ?? "machine-op-key",
    publicKeySha256: overrides.publicKeySha256 ?? "c".repeat(64),
  }));
  mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(home, ".agent-pipeline", "machine.json"), JSON.stringify({
    schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDirectory, pushApprovalDefault: "signature",
    routing: null, language: null, session: null, usage: null, updatedAt: "2026-08-29T00:00:00.000Z",
  }));
  return { homedirFn: () => home, keyDirectory };
}

function noMachineKeyFixture() {
  const home = mkdtempSync(join(SCRATCH, "push-prepare-machine-home-empty-"));
  after(() => rmSync(home, { recursive: true, force: true }));
  return { homedirFn: () => home };
}

// ---------------------------------------------------------------------------
// R7-6j (Spec 22.6 delta item 4, PO decision AC; Elephant rulings (3) and (8) of
// specs/sprint-alfred-epic/plans/0.7-execution-order.md): checkCriticalHumanProofPolicy resolves
// the approval key directory exactly like the shared resolver (resolvePoKeyDirectory() of
// po-human-approval.mjs: explicit > PIPELINE_PO_APPROVAL_DIRECTORY > machine-wide plane > legacy
// per-repository value; a consulted-but-invalid store is a failure, never absent), and its
// trust-on-first-use branch accepts ONLY a key the resolver proved through the machine-wide
// default (source "machine-plane") -- the one tier the real gate (localOperatorAnchorFor) proves.
// The expected directory/tier always comes from resolvePoKeyDirectory() called with the identical
// fixture inputs. Three policy shapes x six rows; each of the three key directories carries a
// DIFFERENT trust-policy.json, so membership of the pinned anchor also proves the tier. Fixture
// homes, fixture git-common-dir and fixture key directories only; the environment variable is
// saved and restored.
// ---------------------------------------------------------------------------
const R76J_ENV = "PIPELINE_PO_APPROVAL_DIRECTORY";
const R76J_DIGEST = Object.freeze({ environment: "e".repeat(64), "machine-plane": "b".repeat(64), "repo-scope": "c".repeat(64) });
const R76J_STRANGER = Object.freeze({ keyReference: "r76j-stranger", publicKeySha256: "9".repeat(64) });
const R76J_ROWS = Object.freeze([
  { n: 1, label: "env set, plane set, legacy set", env: true, plane: "set", legacy: true, expect: "resolved", source: "environment" },
  { n: 2, label: "env unset, plane set, legacy set", env: false, plane: "set", legacy: true, expect: "resolved", source: "machine-plane" },
  { n: 3, label: "env unset, plane absent, legacy set", env: false, plane: "absent", legacy: true, expect: "resolved", source: "repo-scope" },
  { n: 4, label: "env unset, plane absent, legacy absent", env: false, plane: "absent", legacy: false, expect: "unset", source: null },
  { n: 5, label: "env unset, plane invalid, legacy set", env: false, plane: "invalid", legacy: true, expect: "invalid", source: null },
  { n: 6, label: "env set, plane invalid, legacy set", env: true, plane: "invalid", legacy: true, expect: "resolved", source: "environment" },
]);
const R76J_SHAPES = Object.freeze([
  { id: "pinned", label: "pinned set" },
  { id: "empty", label: "trustAnchors []" },
  { id: "tofu", label: "TOFU (no trustAnchor, no trustAnchors)" },
]);
function r76jBuild(rowBase, row) {
  const home = join(rowBase, "home");
  const common = join(rowBase, "common");
  const repo = join(rowBase, "repo");
  const keys = { environment: join(rowBase, "key-env"), "machine-plane": join(rowBase, "key-plane"), "repo-scope": join(rowBase, "key-legacy") };
  for (const directory of [home, common, repo, ...Object.values(keys)]) mkdirSync(directory, { recursive: true });
  for (const [tier, directory] of Object.entries(keys)) {
    writeFileSync(join(directory, "po-public.pem"), "fixture public key\n", "utf8");
    writeFileSync(join(directory, "trust-policy.json"), JSON.stringify({ keyReference: `r76j-key-${tier}`, publicKeySha256: R76J_DIGEST[tier] }), "utf8");
  }
  if (row.plane !== "absent") {
    mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
    const valid = { schema: "pipeline.machine-plane.v1", poKeyDirectory: keys["machine-plane"], pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: "2026-10-07T00:00:00.000Z" };
    writeFileSync(join(home, ".agent-pipeline", "machine.json"), row.plane === "set" ? JSON.stringify(valid) : "{ not json", "utf8");
  }
  if (row.legacy) {
    mkdirSync(join(common, "agent-pipeline"), { recursive: true });
    writeFileSync(join(common, "agent-pipeline", "po-key-directory.json"), JSON.stringify({ schema: "pipeline.po-key-directory.v1", poKeyDirectory: keys["repo-scope"], updatedAt: "2026-10-07T00:00:00.000Z" }), "utf8");
  }
  return { repo, keys, seams: { homedirFn: () => home, gitCommonDirFn: () => common } };
}
function r76jAnchorIn(directory) {
  const { keyReference, publicKeySha256 } = JSON.parse(readFileSync(join(directory, "trust-policy.json"), "utf8"));
  return { keyReference, publicKeySha256 };
}
function r76jPolicyFor(shapeId, oracle, keys) {
  if (shapeId === "tofu") return { ok: true, trustAnchor: null, trustAnchors: null };
  if (shapeId === "empty") return { ok: true, trustAnchor: null, trustAnchors: [] };
  // Resolved rows: only the anchor read from the ORACLE's directory is a member, so a result that
  // names any other tier fails the membership check. Unset/invalid rows: a decoy set holding every
  // fixture key, so a silent fall-through to a lower tier would read as a member.
  const anchors = oracle.status === "resolved"
    ? [R76J_STRANGER, r76jAnchorIn(oracle.directory)]
    : [R76J_STRANGER, ...Object.values(keys).map(r76jAnchorIn)];
  return { ok: true, trustAnchor: null, trustAnchors: anchors };
}
function r76jJudge(shapeId, oracle, result, row4Message) {
  const problems = [];
  const message = String(result?.message ?? "");
  const excerpt = message.slice(0, 90);
  const got = typeof result?.directory === "string" ? basename(result.directory) : "none";
  // Ruling (8): TOFU accepts only source "machine-plane"; every other resolved tier is refused.
  const refusedTier = shapeId === "tofu" && oracle.status === "resolved" && oracle.source !== "machine-plane";
  if (oracle.status === "resolved" && !refusedTier) {
    if (result?.ok !== true) problems.push(`ok is ${result?.ok}, expected true (${excerpt})`);
    if (typeof result?.directory !== "string" || resolve(result.directory) !== resolve(oracle.directory)) {
      problems.push(`directory ${got}, the resolver names ${basename(oracle.directory)} (${oracle.source})`);
    }
    return problems;
  }
  if (result?.directory !== undefined) problems.push(`a directory (${got}) was carried although no key was proved`);
  if (refusedTier) {
    if (result?.ok !== false) problems.push(`ok is ${result?.ok}, expected a refusal of the ${oracle.source} tier`);
    for (const pattern of [/TRUST-ANCHOR-MISSING/, /machine-wide default/i, /only/i, /first[- ]use/i]) {
      if (!pattern.test(message)) problems.push(`refusal message lacks ${pattern} (${excerpt})`);
    }
  } else if (oracle.status === "unset") {
    if (shapeId !== "empty" && result?.ok !== false) problems.push(`ok is ${result?.ok}, expected false with no key directory`);
    if (shapeId === "tofu" && !/TRUST-ANCHOR-MISSING/.test(message)) problems.push(`absent-key message lacks TRUST-ANCHOR-MISSING (${excerpt})`);
  } else {
    if (result?.ok !== false) problems.push(`ok is ${result?.ok}, an invalid store must fail (${excerpt})`);
    if (message === row4Message) problems.push("message is identical to the absent-store row's");
    if (!/invalid/i.test(message)) problems.push(`message does not say the store is invalid (${excerpt})`);
  }
  return problems;
}
test("R7-6j: push-prepare resolves the key directory like the shared resolver and pins first-use keys only from the machine-wide default", () => {
  const base = mkdtempSync(join(tmpdir(), "r76j-pp-"));
  const savedEnv = process.env[R76J_ENV];
  const verdicts = [];
  const row4Messages = {};
  let red = 0;
  try {
    for (const row of R76J_ROWS) {
      const fixture = r76jBuild(join(base, `row-${row.n}`), row);
      if (row.env) process.env[R76J_ENV] = fixture.keys.environment; else delete process.env[R76J_ENV];
      const resolution = resolvePoKeyDirectory({ explicit: undefined, repoRoot: fixture.repo, dependencies: fixture.seams });
      const oracle = { status: resolution.status, directory: resolution.directory ?? null, source: resolution.source ?? null };
      const expectedDirectory = row.source === null ? null : resolve(fixture.keys[row.source]);
      const oracleProblem = oracle.status !== row.expect || oracle.source !== row.source || (oracle.directory === null ? null : resolve(oracle.directory)) !== expectedDirectory
        ? `the oracle answered ${oracle.status}/${oracle.source}, not the table's ${row.expect}/${row.source}`
        : null;
      for (const shape of R76J_SHAPES) {
        let result;
        try {
          result = checkCriticalHumanProofPolicy(fixture.repo, {
            readCriticalHumanProofPolicy: () => r76jPolicyFor(shape.id, oracle, fixture.keys),
            ...fixture.seams,
            humanArgsDeps: { ...fixture.seams },
          });
        } catch (error) {
          result = { ok: undefined, message: `threw: ${error?.message}` };
        }
        if (row.n === 4) row4Messages[shape.id] = String(result.message ?? "");
        const problems = [...(oracleProblem === null ? [] : [oracleProblem]), ...r76jJudge(shape.id, oracle, result, row4Messages[shape.id])];
        if (problems.length > 0) red += 1;
        const verdict = `R7-6j [${shape.label}] row ${row.n} (${row.label}) oracle=${oracle.status}${oracle.source === null ? "" : `/${oracle.source}`}: ${problems.length === 0 ? "GREEN" : `RED - ${problems.join("; ")}`}`;
        verdicts.push(verdict);
        console.log(verdict);
      }
    }
  } finally {
    if (savedEnv === undefined) delete process.env[R76J_ENV]; else process.env[R76J_ENV] = savedEnv;
    rmSync(base, { recursive: true, force: true, maxRetries: 3 });
  }
  assert.equal(red, 0, `${red} of ${R76J_ROWS.length * R76J_SHAPES.length} (shape,row) cases disagree with the shared resolver:\n${verdicts.join("\n")}`);
});

test("checkCriticalHumanProofPolicy: v1/v2 document with no trustAnchor, machine HAS a resolvable operator key -> ok:true, unrestricted-once (trust-on-first-use, NVA-TOFU-1/NVA-CF-TOFUAGREE)", () => {
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: null }),
    ...machinePlaneFixture(),
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /unrestricted, once/);
  assert.match(result.message, /trust-on-first-use/);
});

test("checkCriticalHumanProofPolicy: v1/v2 document with no trustAnchor, machine has NO resolvable operator key -> ok:false, TRUST-ANCHOR-MISSING-shaped (NVA-CF-TOFUAGREE)", () => {
  const result = checkCriticalHumanProofPolicy(FIXTURE_DIR, {
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: null }),
    ...noMachineKeyFixture(),
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /TRUST-ANCHOR-MISSING/);
  assert.ok(result.remedy);
});

// ---------------------------------------------------------------------------
// NVA-N-PUSHDIAG (DoD 1/2) -- ONE fixture policy document, driven through BOTH
// readers (this script's checkCriticalHumanProofPolicy and the authorization
// path's exported authorizeRecordedPush), asserting they agree. Each reader
// being independently correct is exactly what let them disagree before this
// fix; a fixture-level agreement test is the point, not a detail.
// ---------------------------------------------------------------------------

const FIXED_CANDIDATE = { commit: "1".repeat(40), tree: "2".repeat(40) };
function agreementFixtureDir(name) {
  const dir = mkdtempSync(join(SCRATCH, `push-prepare-agree-${name}-`));
  after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "project"), { recursive: true });
  return dir;
}
function agreementAuthorize(dir, machinePlaneDeps = {}) {
  // No approval is recorded at all -- irrelevant to the trust-anchor step, which
  // `authorizeRecordedPush` checks FIRST, before it ever looks at `state.pushApproval`.
  return authorizeRecordedPush({
    projectDir: dir, anchorDir: dir, state: {}, candidate: FIXED_CANDIDATE,
    remote: "origin", destination: "refs/heads/main", now: new Date().toISOString(),
    machinePlaneDeps,
  });
}

// NARROWED (NVA-CF-TOFUAGREE, following NVA-CF-TOFUFIX): the v1-no-anchor case is no longer
// a single "both readers call it open" agreement -- it now depends on whether THIS machine
// has a registered operator key, so both directions are asserted, each hermetically, with the
// SAME `machinePlaneFixture()`/`noMachineKeyFixture()` fixture (`homedirFn`) fed to BOTH
// readers, never to just one -- that shared fixture is what makes "agree" a real claim rather
// than two independently-plausible results.
test("agreement: v1 document, no trustAnchor field, machine HAS a resolvable operator key -> BOTH readers call the route open, trust-on-first-use (NVA-TOFU-1/NVA-CF-TOFUAGREE)", () => {
  const dir = agreementFixtureDir("v1-no-anchor-with-key");
  writeFileSync(
    join(dir, "project", "critical-human-proof.json"),
    JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"] }),
  );
  const machineDeps = machinePlaneFixture();
  const prepared = checkCriticalHumanProofPolicy(dir, { ...machineDeps });
  const authorized = agreementAuthorize(dir, machineDeps);
  assert.equal(prepared.ok, true, "push-prepare must call a v1 document with no trustAnchor open when this machine has a resolvable operator key");
  assert.match(prepared.message, /unrestricted, once/);
  // No proof is recorded at all in this fixture (agreementAuthorize's own state: {}), so the
  // trust-anchor step no longer being what blocks this push -- confirmed by the DIFFERENT
  // failure code below -- proves the two readers agree the route is open, without this
  // specific unconfigured push becoming an automatic pass.
  assert.equal(authorized.authorized, false, "an unconfigured push (no recorded proof at all) must still fail closed");
  assert.notEqual(authorized.code, "PUSH-PROOF-TRUST-ANCHOR-MISSING", "the trust-anchor step itself must NOT be what blocks this push when a local key resolves");
});

test("agreement: v1 document, no trustAnchor field, machine has NO resolvable operator key -> BOTH readers refuse, TRUST-ANCHOR-MISSING (NVA-CF-TOFUFIX/NVA-CF-TOFUAGREE)", () => {
  const dir = agreementFixtureDir("v1-no-anchor-no-key");
  writeFileSync(
    join(dir, "project", "critical-human-proof.json"),
    JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push"] }),
  );
  const machineDeps = noMachineKeyFixture();
  const prepared = checkCriticalHumanProofPolicy(dir, { ...machineDeps });
  const authorized = agreementAuthorize(dir, machineDeps);
  assert.equal(prepared.ok, false, "push-prepare must call a v1 document with no trustAnchor UNAVAILABLE when this machine has no registered operator key");
  assert.match(prepared.message, /TRUST-ANCHOR-MISSING/);
  // The authorization module refuses this BEFORE it ever looks at state.pushApproval (see its
  // own doc comment) -- so on a machine with no local key, the trust-anchor step IS exactly
  // what blocks this push, and both readers now agree on that too.
  assert.equal(authorized.authorized, false);
  assert.equal(authorized.code, "PUSH-PROOF-TRUST-ANCHOR-MISSING", "the trust-anchor step itself must be what blocks this push when no local key resolves");
});

test("agreement: v3 document, explicit EMPTY trustAnchors -> BOTH readers call it unrestricted, but the push still fails closed", () => {
  const dir = agreementFixtureDir("v3-empty");
  writeFileSync(
    join(dir, "project", "critical-human-proof.json"),
    JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [] }),
  );
  // Hermetic like the pre-existing "unrestricted posture" test above: never touch a real
  // local approval directory, only this fixture.
  const prepared = checkCriticalHumanProofPolicy(dir, { parseHumanArgs: () => ({ directory: dir }), exists: () => false });
  const authorized = agreementAuthorize(dir);
  assert.equal(prepared.ok, true, "push-prepare must call an explicit empty v3 set unrestricted");
  assert.match(prepared.message, /unrestricted/);
  // The empty set must NOT become "any push is authorized": with no approval recorded at
  // all, the route is open to any well-formed KEY, but this specific push still has nothing
  // to verify a signature against, and must still refuse -- fails closed, not silently open.
  assert.equal(authorized.authorized, false, "an empty v3 trustAnchors set must not become an automatic pass");
  assert.notEqual(authorized.code, "PUSH-PROOF-TRUST-ANCHOR-MISSING", "the trust-anchor step itself must NOT be what blocks an empty v3 set");
});

// ---------------------------------------------------------------------------
// NVA-J-PUSHPREPGATE -- isSecurityGateActive() respects gates.security
// ---------------------------------------------------------------------------

test("isSecurityGateActive: no manifest / no security gate configured -> false", () => {
  const active = isSecurityGateActive(FIXTURE_DIR, { loadManifestSafe: () => null });
  assert.equal(active, false);
});

test("isSecurityGateActive: gates.security.mode = 'off' -> false", () => {
  const active = isSecurityGateActive(FIXTURE_DIR, {
    loadManifestSafe: () => ({ gates: { security: { mode: "off" } } }),
  });
  assert.equal(active, false);
});

test("isSecurityGateActive: gates.security.mode = 'blocking' -> true", () => {
  const active = isSecurityGateActive(FIXTURE_DIR, {
    loadManifestSafe: () => ({ gates: { security: { mode: "blocking" } } }),
  });
  assert.equal(active, true);
});

// ---------------------------------------------------------------------------
// resolveFeatureContext / criticalArtifactPaths
// ---------------------------------------------------------------------------

test("resolveFeatureContext: derives specPath as a sibling of planPath", () => {
  const result = resolveFeatureContext(FIXTURE_DIR, {
    readState: () => ({ status: "ok", state: { activeFeature: { id: "nova-x", planPath: "specs/sprint-nova-epic/plans/nova-x.md" } } }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.specPath, "specs/sprint-nova-epic/plans/spec.md");
});

test("resolveFeatureContext: no active feature -> ok:false", () => {
  const result = resolveFeatureContext(FIXTURE_DIR, { readState: () => ({ status: "ok", state: {} }) });
  assert.equal(result.ok, false);
});

// Candidate 16d (PO decision 2026-11-01): after the feature close there is no active feature; the push is then bound to the most recently
// closed feature whose close commit is an ancestor of HEAD and whose PRD and spec are in HEAD's tree.
test("resolveFeatureContext: after the close the most recently closed feature carries the push, only with its close commit in history and its PRD and spec in HEAD", () => {
  const root = mkdtempSync(join(tmpdir(), "push-prepare-closed-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "--quiet");
    mkdirSync(join(root, "specs", "demo"), { recursive: true });
    writeFileSync(join(root, "specs", "demo", "prd.md"), "# prd\n");
    writeFileSync(join(root, "specs", "demo", "spec.md"), "# spec\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "close commit");
    const forCommit = git("rev-parse", "HEAD").stdout.trim();
    const entry = (over = {}) => ({ id: "demo", planPath: "specs/demo/prd.md", phaseAtClose: null, architectureImpact: "no-architecture-impact", closedAt: "2026-11-01T10:00:00.000Z", closedBy: "PO", forCommit, ...over });
    const ctx = (state) => resolveFeatureContext(root, { readState: () => ({ status: "ok", state }) });
    const ok = ctx({ closedFeatures: [entry()] });
    assert.deepEqual({ ok: ok.ok, featureId: ok.featureId, planPath: ok.planPath, specPath: ok.specPath, closedFeature: ok.closedFeature },
      { ok: true, featureId: "demo", planPath: "specs/demo/prd.md", specPath: "specs/demo/spec.md", closedFeature: true });
    assert.equal(ctx({ closedFeatures: [entry({ forCommit: "0".repeat(40) })] }).ok, false, "a close commit that is not in history");
    assert.equal(ctx({ closedFeatures: [entry({ planPath: "specs/demo/missing.md" })] }).ok, false, "a PRD that is not in HEAD");
    assert.equal(ctx({ closedFeatures: [] }).ok, false, "no closed feature");
    assert.equal(ctx({ closedFeatures: [entry()], activeFeature: { id: "" } }).ok, false, "an active feature slot, even a broken one, never falls back");
    assert.match(ctx({}).message, /no closed feature whose close commit this push delivers/u, "the refusal names the closed-feature condition");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("criticalArtifactPaths: agent-side push artifacts stay in repository scratch", () => {
  const paths = criticalArtifactPaths(FIXTURE_DIR, {
    gitCommonDir: () => "/external/po-dir/.fake-common",
    criticalPushScratchArtifactPaths: () => ({
      request: `${FIXTURE_DIR}/scratch/critical-push-request-0123456789ab.json`,
      proof: `${FIXTURE_DIR}/scratch/critical-push-proof-0123456789ab.json`,
      authority: `${FIXTURE_DIR}/scratch/critical-push-authority-0123456789ab.json`,
      signer: `${FIXTURE_DIR}/scratch/critical-push-signer-0123456789ab.json`,
    }),
  });
  assert.equal(paths.request, `${FIXTURE_DIR}/scratch/critical-push-request-0123456789ab.json`);
  assert.equal(paths.proof, `${FIXTURE_DIR}/scratch/critical-push-proof-0123456789ab.json`);
  assert.equal(paths.authority, `${FIXTURE_DIR}/scratch/critical-push-authority-0123456789ab.json`);
});

// ---------------------------------------------------------------------------
// Cross-runner human hand-off: the default output is already bounded and
// shell-specific. There is no flat F7 command to copy first.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// pushPrepareReport -- end to end, all preconditions met vs. unmet
// ---------------------------------------------------------------------------

function readyDeps(overrides = {}) {
  return {
    dir: FIXTURE_DIR,
    gitHead: () => HEAD,
    gitStatus: () => "",
    ghSpawn: () => ({ status: 1, stdout: "", stderr: "" }),
    exists: (path) => path.endsWith("push-threat-model.md") || path.endsWith("trust-policy.json"),
    readFile: (path) => {
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "local-po-key", publicKeySha256: "a".repeat(64), humanName: "Test Human" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence());
      if (path.endsWith("security-latest.json")) return JSON.stringify({ exitCode: 0, commit: HEAD });
      throw new Error(`unexpected read: ${path}`);
    },
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: [] }),
    parseHumanArgs: () => ({ directory: "/external/po-dir" }),
    // These older preparation examiners test other gates; their synthetic
    // State is not an approved plan. The dedicated review cases below use
    // the real requirement resolver instead of granting this test-only seam.
    readState: () => ({ status: "ok", state: { activeFeature: { id: "nova-push-prepare", planPath: "specs/sprint-nova-epic/plans/nova-push-prepare.md" } } }),
    requiresPublicationReview: () => false,
    gitCommonDir: () => "/external/po-dir/.fake-common",
    derivePoGateRepositoryFingerprint: () => "0123456789ab",
    now: () => new Date("2026-08-16T20:00:00.000Z"),
    pipelineStateRun: (argv) => {
      console.log(JSON.stringify({
        schema: "pipeline.push-subject-preview.v1",
        subjectSha256: "7fefc0ada3b7726f39460bf7e001ed4b71ad66c173f0132d00fcbd0648f5601a",
      }));
      return 0;
    },
    authorizeCriticalPushCommand: ({ repoRoot, featureId, plan, spec, subjectSha256, expiresAt }) => ({
      executable: "node",
      argv: [
        "/plugin-root/scripts/po-human-approval.mjs", "authorize-critical",
        "--repo-root", repoRoot, "--feature-id", featureId,
        "--plan", plan, "--spec", spec, "--kind", "push",
        "--subject-sha256", subjectSha256, "--expires-at", expiresAt,
      ],
    }),
    ...overrides,
  };
}

// A18-M2: a prepare-push-subject refusal for the missing push threat model names the same remedy checkPushThreatModel names.
test("A18-M2 pushPrepareReport names materialize-push-threat-model when prepare-push-subject refuses CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE", () => {
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({
    pipelineStateRun: () => {
      console.error("Error: prepare-push-subject refused (CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE); no push threat-model artifact exists yet.");
      return 2;
    },
  }));
  assert.equal(result.report.ready, false);
  const check = result.report.checks.find(entry => entry.id === "subject-hash");
  assert.equal(check.ok, false);
  assert.match(check.message, /CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE/u);
  assert.match(check.remedy, /pipeline-state\.mjs materialize-push-threat-model/u);
  const other = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ pipelineStateRun: () => 2 }));
  assert.doesNotMatch(other.report.checks.find(entry => entry.id === "subject-hash").remedy, /materialize-push-threat-model/u, "an unrelated refusal keeps its own remedy");
});

// C20 G20-30: the signature lands in the scratch mirror the report names; the agent waits for that one file itself (the PO reports nothing back).
test("G20-30 pushPrepareReport: the signing step names the scratch proof and the agent's own bounded wait", () => {
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({
    criticalPushScratchArtifactPaths: () => ({
      request: `${FIXTURE_DIR}/scratch/critical-push-request-0123456789ab.json`,
      proof: `${FIXTURE_DIR}/scratch/critical-push-proof-0123456789ab.json`,
      authority: `${FIXTURE_DIR}/scratch/critical-push-authority-0123456789ab.json`,
      signer: `${FIXTURE_DIR}/scratch/critical-push-signer-0123456789ab.json`,
    }),
  }));
  assert.equal(result.report.ready, true);
  const wait = result.report.awaitSignature;
  assert.equal(wait.proofPath, "scratch/critical-push-proof-0123456789ab.json");
  assert.equal(wait.reportBackRequired, false);
  assert.equal(wait.signatureWaitMode, "auto");
  assert.ok(wait.waitAction.argv[0].endsWith("proof-wait.mjs"));
  assert.deepEqual(wait.waitAction.argv.slice(1, 5), ["--root", FIXTURE_DIR, "--proof", wait.proofPath]);
  assert.match(result.lines.awaitProof, /proof-wait\.mjs/u);
  assert.match(result.lines.awaitProof, /run_in_background: true/u);
  assert.match(result.lines.awaitProof, /WaitMsBeforeAsync: 500/u);
  assert.match(result.lines.awaitProof, /exec_command/u);
  assert.match(result.lines.signAndWait, /proof-wait\.mjs/u);
  assert.equal(result.lines.awaitProof.split(/\r?\n/u).every((l) => l.length <= 72), true);
  assert.equal(result.lines.signAndWait.split(/\r?\n/u).every((l) => l.length <= 72), true);
  // C75 O2 (R-4; AC-264 closest accepted criterion, Spec unchanged): the card says how long the signing command stays valid, from the expiry the command itself carries.
  assert.match(result.report.awaitSignature.poNow, /The command can be signed until .* after that it is void/u);
});

// C20e G20-76: the scratch mirror names are one fixed fingerprint per repository, so an older signature's mirror can sit at the proof path;
// the report's wait therefore carries the prepared subject and ends only for a proof whose request carries exactly it.
test("G20-76 pushPrepareReport: the wait action carries the prepared subject", () => {
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({
    criticalPushScratchArtifactPaths: () => ({
      request: `${FIXTURE_DIR}/scratch/critical-push-request-0123456789ab.json`,
      proof: `${FIXTURE_DIR}/scratch/critical-push-proof-0123456789ab.json`,
      authority: `${FIXTURE_DIR}/scratch/critical-push-authority-0123456789ab.json`,
      signer: `${FIXTURE_DIR}/scratch/critical-push-signer-0123456789ab.json`,
    }),
  }));
  assert.equal(result.report.ready, true);
  const subject = result.report.subjectSha256;
  assert.match(subject, /^[a-f0-9]{64}$/u);
  const argv = result.report.awaitSignature.waitAction.argv;
  assert.deepEqual(argv.slice(-2), ["--subject", subject], "the wait ends only for the subject the report prepared");
  assert.match(result.report.awaitSignature.afterSigning, /expected subject/u);
});

test("pushPrepareReport: all preconditions met -> ready:true, all three commands rendered", () => {
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps());
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true);
  assert.equal(result.report.subjectSha256, "7fefc0ada3b7726f39460bf7e001ed4b71ad66c173f0132d00fcbd0648f5601a");
  assert.ok(result.lines.authorize.length > 0);
  assert.ok(result.lines.approvePush.length > 0);
  const humanText = [result.lines.authorize.join("\n"), result.lines.approvePush.join("\n"), result.lines.gitPush].join("\n");
  assert.match(humanText, /Step: human authorize-critical(?:, option A: WSL terminal)?\nPOSIX:/u);
  assert.match(humanText, /authorizes only this prepared remote push/u);
  assert.match(humanText, /configured approval directory is resolved automatically/u);
  assert.match(humanText, /Step: agent approve-push\nPOSIX:/u);
  assert.match(humanText, /Step: agent push\nPOSIX:/u);
  assert.match(humanText, /PowerShell:/u);
  assert.doesNotMatch(humanText, /--directory|\/external\/po-dir/u);
  assert.ok(isAbsolute(PIPELINE_STATE_SCRIPT_PATH));
  assert.match(PIPELINE_STATE_SCRIPT_PATH.replaceAll("\\", "/"), /\/plugins\/pipeline-core\/scripts\/pipeline-state\.mjs$/u);
  const source = readFileSync(fileURLToPath(new URL("./push-prepare.mjs", import.meta.url)), "utf8");
  assert.match(source, /PIPELINE_STATE_SCRIPT_PATH, "approve-push"/u);
  assert.match(humanText, /cmd\.exe:/u);
  assert.equal(humanText.split(/\r?\n/u).every((line) => line.length <= 72), true, humanText);
  assert.doesNotMatch(humanText, /^git push origin HEAD:refs\/heads\/main$/mu);
  assert.doesNotMatch(humanText, /render-copy-safe|available on demand/u);
});

// C70 X (T1 S2; AC-264, PRD and Spec unchanged): where the report binds the push subject, a HEAD that the recorded approval already admits (one signature taken at the acceptance
// stop over the accepted candidate, decided by the shared authorizeRecordedPush) needs no second signature; everything else keeps the signing steps above.
test("C70-X-PP1 pushPrepareReport: a HEAD admitted by a recorded merged approval needs no second signature and names the accepted candidate", () => {
  const merged = { acceptedCommit: "a".repeat(40), deliveryTip: HEAD, featureId: "demo-feature" };
  const asked = [];
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({
    mergedFollowUpAdmission: (dir, input) => { asked.push(input); return merged; },
    pipelineStateRun: () => { throw new Error("must not prepare a push subject: no second signature is needed"); },
  }));
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true);
  assert.deepEqual(result.report.mergedFollowUp, merged);
  assert.equal(Object.hasOwn(result.report, "subjectSha256"), false);
  assert.equal(Object.hasOwn(result.report, "signaturePurpose"), false);
  assert.deepEqual(result.lines.authorize, []);
  assert.deepEqual(result.lines.approvePush, []);
  assert.match(result.lines.gitPush, /Step: agent push/u);
  assert.deepEqual(asked, [{ headCommit: HEAD, remote: "origin", destination: "refs/heads/main" }]);
  const slim = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ mergedFollowUpAdmission: () => { throw new Error("the checkpoint profile never asks"); } }), { profile: "feature-checkpoint" });
  assert.equal(Object.hasOwn(slim.report, "mergedFollowUp"), false);
});

test("C70-X-PP2 mergedFollowUpAdmission: only an authorized merged decision for HEAD admits; any refusal, other record or fault keeps the signing steps", async () => {
  const { mergedFollowUpAdmission } = await import("./push-prepare.mjs");
  const merged = { acceptedCommit: "a".repeat(40), deliveryTip: HEAD, featureId: "demo-feature" };
  const record = { forCommit: "a".repeat(40), deliveryTip: HEAD, remote: "origin", destination: "refs/heads/main", followUp: { rule: "close-own-paths.v1", featureId: "demo-feature", maxCommits: 3 } };
  const input = { headCommit: HEAD, remote: "origin", destination: "refs/heads/main" };
  const deps = (over = {}) => ({ readState: () => ({ status: "ok", state: { pushApproval: { lastApproved: record } } }), spawn: () => ({ status: 0, stdout: `${"b".repeat(40)}\n` }), authorizeRecordedPush: () => ({ authorized: true, code: "PUSH-PROOF-VERIFIED", merged }), ...over });
  assert.deepEqual(mergedFollowUpAdmission("/fixture", input, deps()), merged);
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ authorizeRecordedPush: () => ({ authorized: false, code: "PUSH-PROOF-COMMIT-MISMATCH" }) })), null);
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ authorizeRecordedPush: () => ({ authorized: true, code: "PUSH-PROOF-VERIFIED" }) })), null, "an exact-commit authorization is not the merged mode");
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ readState: () => ({ status: "ok", state: { pushApproval: { lastApproved: { ...record, followUp: undefined } } } }) })), null);
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ readState: () => ({ status: "ok", state: { pushApproval: { lastApproved: { ...record, forCommit: HEAD } } } }) })), null, "an approval for HEAD itself is the exact-commit rule");
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ authorizeRecordedPush: () => { throw new Error("fault"); } })), null);
  assert.equal(mergedFollowUpAdmission("/fixture", input, deps({ spawn: () => ({ status: 1, stdout: "" }) })), null, "an unresolvable tree admits nothing");
  assert.equal(mergedFollowUpAdmission("/fixture", { ...input, headCommit: null }, deps()), null);
});

test("rigor one publication requires candidate-bound independent Critic and Verify", () => {
  const argv = ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"];
  const state = { activeFeature: { id: "reviewed", planPath: "specs/reviewed/prd.md" }, planSubmission: { profile: "feature" } };
  const missing = pushPrepareReport(argv, readyDeps({ readState: () => ({ status: "ok", state }),
    requiresPublicationReview: () => true,
    checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }) }));
  assert.equal(missing.report.ready, false);
  assert.equal(missing.report.checks.find((check) => check.id === "critic-bound-verify")?.ok, false);
  const reviewed = pushPrepareReport(argv, readyDeps({ readState: () => ({ status: "ok", state }),
    requiresPublicationReview: () => true,
    checkCriticBoundVerify: () => ({ ok: true, code: "critic-bound-verify-valid" }) }));
  assert.equal(reviewed.report.ready, true);
  const checkpoint = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/reviewed", "--checkpoint"],
    readyDeps({ readState: () => ({ status: "ok", state }), requiresPublicationReview: () => true,
      loadManifestSafe: blockingSecurity }), slimOptions);
  assert.equal(checkpoint.report.checks.some((check) => check.id === "critic-bound-verify"), false);
});

test("retained rigor after close still requires candidate review", () => {
  const state = { closedFeatures: [{ id: "reviewed" }], rigorHistory: [{ body: {
    featureId: "reviewed", observation: { retainedProfile: "feature" },
  } }] };
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({ readState: () => ({ status: "ok", state }),
      requiresPublicationReview: () => true,
      checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }) }));
  assert.equal(result.report.checks.find((check) => check.id === "critic-bound-verify")?.ok, false);
});

const ROUTE_ARGV = ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"];
const ROUTE_STATE = { activeFeature: { id: "reviewed", planPath: "specs/reviewed/prd.md" }, planSubmission: { profile: "feature" } };
const routeCheck = (checkCriticBoundVerify, argv = ROUTE_ARGV, options) => pushPrepareReport(argv,
  readyDeps({ readState: () => ({ status: "ok", state: ROUTE_STATE }), requiresPublicationReview: () => true, checkCriticBoundVerify }),
  options).report.checks.find((check) => check.id === "critic-bound-verify");

test("critic-bound-verify remedy for private-critic-binding-unavailable names the concrete Critic route", () => {
  const check = routeCheck(() => ({ ok: false, code: "private-critic-binding-unavailable" }));
  assert.equal(check.ok, false);
  assert.match(check.remedy, /critic-dispatch-preflight\.mjs/u);
  assert.match(check.remedy, /\$\{PIPELINE_PLUGIN_ROOT\}/u);
  assert.match(check.remedy, /merge base/u);
  assert.match(check.remedy, /publication target/u);
  // N29 (D232 batch): a FAIL with only minor findings is bound by the PO's signed residual acceptance; the hint names that route and the reason class.
  assert.match(check.remedy, /approve-residual-acceptance --by <name> --critic-packet <packet-id>/u);
  assert.match(check.remedy, /--reason-class uncorrectable-past-authorship/u);
  assert.doesNotMatch(check.remedy, /[\r\n]/u);
});

test("critic-bound-verify remedy for another failure code keeps the generic lifecycle text", () => {
  const check = routeCheck(() => ({ ok: false, code: "verify-evidence-not-exact-green" }));
  assert.equal(check.ok, false);
  assert.equal(check.remedy, "complete the independent Critic review and exact-candidate Verify lifecycle before publication");
  assert.doesNotMatch(check.remedy, /critic-dispatch-preflight|merge base/u);
});

test("critic-bound-verify carries no remedy when the candidate is qualified", () => {
  const check = routeCheck(() => ({ ok: true, code: "critic-bound-verify-valid" }));
  assert.equal(check.ok, true);
  assert.equal("remedy" in check, false);
});

test("checkpoint profile still has no critic-bound-verify check with the route remedy in place", () => {
  const check = routeCheck(() => ({ ok: false, code: "private-critic-binding-unavailable" }),
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/reviewed", "--checkpoint"],
    slimOptions);
  assert.equal(check, undefined);
});

test("pushPrepareReport: inspection mode never folds a pending approval write", () => {
  let foldCalls = 0;
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({
      gitStatus: () => " M project/pipeline-state.json\n",
      foldPendingApprovalWrite: () => {
        foldCalls += 1;
        throw new Error("inspection mode must not invoke the mutating fold");
      },
    }),
    { foldPendingApprovalWrite: false },
  );
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  assert.equal(result.report.checks.find((check) => check.id === "working-tree-clean")?.ok, false);
  assert.equal(foldCalls, 0);
});

test("committed global chat reports chat-attributed-unattested and omits all proof/key preparation", () => {
  const root = foldFixtureRepo({ humanApproval: "chat", pushApproval: "signature" });
  let proofPolicyReads = 0;
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({
      dir: root,
      readCriticalHumanProofPolicy: () => {
        proofPolicyReads += 1;
        throw new Error("global chat must not resolve a key, anchor, or proof policy");
      },
      authorizeCriticalPushCommand: () => {
        throw new Error("global chat must not render the signature command");
      },
    }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true, JSON.stringify(result.report.checks));
  assert.equal(result.report.humanApproval, "chat-attributed-unattested");
  assert.equal(proofPolicyReads, 0);
  assert.deepEqual(result.lines.authorize, []);
  const rendered = [result.lines.approvePush.join("\n"), result.lines.gitPush].join("\n");
  assert.doesNotMatch(rendered, /authorize-critical|proof|anchor|key|directory/u);
});

test("legacy chat policy conflict is reported before pending approval folding", () => {
  let foldCalls = 0;
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    {
      dir: FIXTURE_DIR,
      gitHead: () => HEAD,
      readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "gates.push_approval", scope: "legacy" }),
      criticalProofWaiverFor: () => ({ waived: false, code: "CRITICAL-PROOF-MODE-CONFLICT" }),
      foldPendingApprovalWrite: () => { foldCalls += 1; },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  assert.equal(result.report.checks.length, 1);
  assert.equal(result.report.checks[0].id, "critical-proof-mode-conflict");
  assert.match(result.report.checks[0].message, /CRITICAL-PROOF-MODE-CONFLICT/u);
  assert.equal(result.lines, null);
  assert.equal(foldCalls, 0);
});

test("printReport keeps stdout machine-readable and sends the bounded human commands to stderr", () => {
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps(),
  );
  let stdout = "";
  let stderr = "";
  printReport(result, {
    write: (text) => { stdout += text; },
    writeError: (text) => { stderr += text; },
  });
  assert.deepEqual(JSON.parse(stdout), result.report);
  assert.match(stderr, /Step: human authorize-critical/u);
  assert.match(stderr, /Step: agent approve-push/u);
  assert.match(stderr, /Step: agent push/u);
  assert.equal(stderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, stderr);
  assert.doesNotMatch(stdout, /Step: human authorize-critical|Step: agent approve-push|Step: agent push/u);
});

test("C72 W2-CL C28: the printed push preparation ends with the signing command and the exact wait together", () => {
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps());
  let stderr = "";
  printReport(result, { write: () => {}, writeError: (text) => { stderr += text; } });
  const pairAt = stderr.indexOf("Signing command & Waiter v2 (hand poNow verbatim to the PO):");
  assert.ok(pairAt > stderr.indexOf("Step: agent push"), "the signing block comes last, after the approve-push and push lines");
  const pair = stderr.slice(pairAt);
  assert.match(pair, /Step: human authorize-critical/u, "the signing command is in the block");
  assert.match(pair, /proof-wait\.mjs[\s\S]*approve-push\./u);
  assert.equal(pair.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, pair);
});

test("pushPrepareReport: v1/v2 trust-on-first-use uses the registered machine key directory without exposing it in command rendering", () => {
  const machine = machinePlaneFixture();
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({
      ...machine,
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: null }),
      authorizeCriticalPushCommand: () => {
        return {
          executable: "node",
          argv: [
            "/plugin-root/scripts/po-human-approval.mjs", "authorize-critical",
            "--repo-root", FIXTURE_DIR,
          ],
        };
      },
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true, JSON.stringify(result.report.checks));
  assert.equal(result.report.checks.some((check) => check.id === "approval-directory"), false);
  assert.ok(result.lines.authorize.length > 0);
  assert.doesNotMatch(result.lines.authorize.join("\n"), new RegExp(machine.keyDirectory.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u"));
  assert.doesNotMatch(result.lines.authorize.join("\n"), /--directory/u);
  assert.ok(result.lines.approvePush.length > 0);
  assert.match(result.lines.gitPush, /^Step: agent push\nPOSIX:/u);
});

test("pushPrepareReport: v1/v2 trust-on-first-use leaves private directory resolution to the human command", () => {
  const machine = machinePlaneFixture();
  let renderedDirectory;
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({
      ...machine,
      readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchor: null, trustAnchors: null }),
      authorizeCriticalPushCommand: ({ directory }) => {
        renderedDirectory = directory;
        return {
          executable: "node",
          argv: [
            "/plugin-root/scripts/po-human-approval.mjs", "authorize-critical",
            "--repo-root", FIXTURE_DIR,
          ],
        };
      },
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true, JSON.stringify(result.report.checks));
  assert.equal(result.report.checks.some((check) => check.id === "approval-directory"), false);
  assert.equal(renderedDirectory, null);
  assert.ok(result.lines.authorize.length > 0);
  assert.ok(result.lines.approvePush.length > 0);
  assert.match(result.lines.gitPush, /^Step: agent push\nPOSIX:/u);
  const humanCommands = result.lines.authorize.join("\n");
  assert.equal(humanCommands.includes(machine.keyDirectory), false);
  assert.doesNotMatch(humanCommands, /--directory/u);
});

test("pushPrepareReport: one unmet precondition -> ready:false, no command lines, remedy present", () => {
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({ gitStatus: () => " M dirty.mjs\n" }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  assert.equal(result.lines, null);
  const failing = result.report.checks.find((check) => check.id === "working-tree-clean");
  assert.equal(failing.ok, false);
  assert.ok(failing.remedy);
});

test("pushPrepareReport: verify-evidence check reads the shared VERIFY_EVIDENCE_DEFAULT_PATH constant", () => {
  const readPaths = [];
  const deps = readyDeps({
    readFile: (path) => {
      readPaths.push(path);
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "local-po-key", publicKeySha256: "a".repeat(64), humanName: "Test Human" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence());
      if (path.endsWith("security-latest.json")) return JSON.stringify({ exitCode: 0, commit: HEAD });
      throw new Error(`unexpected read: ${path}`);
    },
  });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  const verifyCheck = result.report.checks.find((check) => check.id === "verify-evidence");
  assert.equal(verifyCheck.ok, true);
  assert.ok(readPaths.some((path) => path.replaceAll("\\", "/").endsWith(VERIFY_EVIDENCE_DEFAULT_PATH)), "expected a read of the shared VERIFY_EVIDENCE_DEFAULT_PATH");
});

test("pushPrepareReport: bad argv -> {ok:false, error}", () => {
  const result = pushPrepareReport(["--remote", "origin"], readyDeps());
  assert.equal(result.ok, false);
  assert.ok(result.error);
});

// ---------------------------------------------------------------------------
// NVA-J-PUSHPREPGATE -- pushPrepareReport() honors gates.security end to end
// (backlog/items/2026-08-28-the-push-gate-is-unsatisfiable-in-any-installed-plugin-deployment.md)
// ---------------------------------------------------------------------------

test("pushPrepareReport: gates.security off -> no security-evidence check, ready:true even without evidence/security-latest.json", () => {
  const deps = readyDeps({
    loadManifestSafe: () => ({ gates: { security: { mode: "off" } } }),
    readFile: (path) => {
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "local-po-key", publicKeySha256: "a".repeat(64), humanName: "Test Human" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence());
      if (path.endsWith("security-latest.json")) throw new Error("ENOENT -- security evidence must not be read when the gate is off");
      throw new Error(`unexpected read: ${path}`);
    },
  });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true);
  assert.equal(result.report.checks.find((check) => check.id === "security-evidence"), undefined);
});

test("pushPrepareReport: gates.security blocking, good evidence -> security-evidence check present and ok", () => {
  const deps = readyDeps({ loadManifestSafe: () => ({ gates: { security: { mode: "blocking" } } }) });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true);
  const securityCheck = result.report.checks.find((check) => check.id === "security-evidence");
  assert.equal(securityCheck.ok, true);
});

test("pushPrepareReport: gates.security blocking, missing evidence -> ready:false, security-evidence check present and failing", () => {
  const deps = readyDeps({
    loadManifestSafe: () => ({ gates: { security: { mode: "blocking" } } }),
    readFile: (path) => {
      if (path.endsWith("trust-policy.json")) return JSON.stringify({ keyReference: "local-po-key", publicKeySha256: "a".repeat(64), humanName: "Test Human" });
      if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence());
      if (path.endsWith("security-latest.json")) throw new Error("ENOENT");
      throw new Error(`unexpected read: ${path}`);
    },
  });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  const securityCheck = result.report.checks.find((check) => check.id === "security-evidence");
  assert.equal(securityCheck.ok, false);
  assert.match(securityCheck.message, /missing or unreadable/);
});

test("pushPrepareReport: HEAD unresolved + gates.security off -> no security-evidence failure pushed", () => {
  const deps = readyDeps({
    gitHead: () => null,
    loadManifestSafe: () => ({ gates: { security: { mode: "off" } } }),
  });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  assert.equal(result.report.checks.find((check) => check.id === "security-evidence"), undefined);
  const verifyCheck = result.report.checks.find((check) => check.id === "verify-evidence");
  assert.equal(verifyCheck.ok, false);
});

test("pushPrepareReport: HEAD unresolved + gates.security blocking -> security-evidence failure still pushed", () => {
  const deps = readyDeps({
    gitHead: () => null,
    loadManifestSafe: () => ({ gates: { security: { mode: "blocking" } } }),
  });
  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, false);
  const securityCheck = result.report.checks.find((check) => check.id === "security-evidence");
  assert.equal(securityCheck.ok, false);
});

// ---------------------------------------------------------------------------
// PUSHSIG-S4c -- slim feature-checkpoint profile
// ---------------------------------------------------------------------------

const CHECKPOINT_ARGV = ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/x"];
const slimOptions = { profile: "feature-checkpoint", sourceRef: "refs/heads/feat/x" };
const checkpointPolicy = { schema: "pipeline.push-destination-policy.v1", checkpointNamespace: "refs/heads/feat/" };
const blockingSecurity = () => ({ gates: { security: { mode: "blocking" } }, pushDestinationPolicy: checkpointPolicy });

test("PUSHSIG-S4c: slim profile omits both evidence ids and keeps every other check id", () => {
  const deps = readyDeps({ loadManifestSafe: blockingSecurity });
  const slim = pushPrepareReport(CHECKPOINT_ARGV, deps, slimOptions);
  const full = pushPrepareReport(CHECKPOINT_ARGV, deps);
  const slimIds = slim.report.checks.map((check) => check.id);
  const fullIds = full.report.checks.map((check) => check.id);
  assert.equal(slim.report.profile, "feature-checkpoint");
  assert.equal(slim.report.ready, true);
  assert.equal(slimIds.includes("verify-evidence"), false);
  assert.equal(slimIds.includes("security-evidence"), false);
  assert.deepEqual(slimIds.filter((id) => id !== "checkpoint-destination"), fullIds.filter((id) => id !== "verify-evidence" && id !== "security-evidence"));
  assert.ok(slimIds.includes("working-tree-clean") && slimIds.includes("push-threat-model") && slimIds.includes("critical-human-proof-policy"));
  // Value-less --checkpoint on argv selects the same profile.
  const viaFlag = pushPrepareReport([...CHECKPOINT_ARGV, "--checkpoint"], deps);
  assert.equal(viaFlag.report.profile, "feature-checkpoint");
  assert.equal(viaFlag.report.checks.some((check) => check.id === "verify-evidence"), false);
});

test("PUSHSIG-S4c regression: default profile still has both evidence checks and an unchanged HEAD push line", () => {
  const result = pushPrepareReport(CHECKPOINT_ARGV, readyDeps({ loadManifestSafe: blockingSecurity }));
  const ids = result.report.checks.map((check) => check.id);
  assert.ok(ids.includes("verify-evidence"));
  assert.ok(ids.includes("security-evidence"));
  assert.equal(result.report.profile, undefined);
  assert.match(result.lines.gitPush, /git push origin HEAD:refs\/heads\/feat\/x/u);
  assert.doesNotMatch(result.lines.gitPush, /-C/u);
  // Stale Verify evidence still blocks the default profile.
  const stale = pushPrepareReport(CHECKPOINT_ARGV, readyDeps({ readFile: (path) => (path.endsWith("verify-latest.json") ? JSON.stringify({ exitCode: 0, commit: "deadbeef" }) : readyDeps().readFile(path)) }));
  assert.equal(stale.report.ready, false);
});

test("PF-32: --checkpoint without a checkpoint policy, or to a destination the guard would not classify as one, is refused before any signing command", () => {
  for (const [manifest, sourceRef, remedy] of [
    [{ gates: { security: { mode: "blocking" } } }, "refs/heads/feat/x", /opt in once: add "pushDestinationPolicy: .*then approve the plan again/u],
    [blockingSecurity(), "refs/heads/feat/other", /same name under the checkpoint namespace/u],
  ]) {
    const result = pushPrepareReport(CHECKPOINT_ARGV, readyDeps({ loadManifestSafe: () => manifest }), { ...slimOptions, sourceRef });
    assert.equal(result.report.ready, false);
    assert.equal(result.lines, null, "no signing command is printed for a push the guard would not admit as a checkpoint");
    const check = result.report.checks.find((row) => row.id === "checkpoint-destination");
    assert.equal(check.ok, false); assert.match(check.message, /protected publication/u); assert.match(check.remedy, remedy);
  }
  const admitted = pushPrepareReport(CHECKPOINT_ARGV, readyDeps({ loadManifestSafe: blockingSecurity }), slimOptions);
  assert.equal(admitted.report.checks.find((row) => row.id === "checkpoint-destination").ok, true);
});

test("PUSHSIG-S4c: profile note and sourceRef push line appear only in the slim profile", () => {
  const deps = readyDeps({ loadManifestSafe: blockingSecurity });
  const slim = pushPrepareReport(CHECKPOINT_ARGV, deps, slimOptions);
  const full = pushPrepareReport(CHECKPOINT_ARGV, deps);
  assert.match(slim.lines.profileNote, /feature checkpoint: no Verify\/security\/Critic evidence/u);
  assert.equal("profileNote" in full.lines, false);
  const gitPush = slim.lines.gitPush.replaceAll("'\nCMD=${CMD}'", ""); // a deep checkout path wraps the refspec
  assert.match(gitPush, /refs\/heads\/feat\/x:refs\/heads\/feat\/x/u); assert.doesNotMatch(gitPush, /HEAD:refs/u);
  let stderr = "";
  printReport(slim, { write: () => {}, writeError: (text) => { stderr += text; } });
  assert.match(stderr, /feature checkpoint: no Verify/u);
  stderr = "";
  printReport(full, { write: () => {}, writeError: (text) => { stderr += text; } });
  assert.doesNotMatch(stderr, /feature checkpoint/u);
});

test("PUSHSIG-S4c: slim profile with unresolved HEAD -> failing head-commit check", () => {
  const result = pushPrepareReport(CHECKPOINT_ARGV, readyDeps({ gitHead: () => null }), slimOptions);
  assert.equal(result.report.ready, false);
  assert.equal(result.lines, null);
  const head = result.report.checks.find((check) => check.id === "head-commit");
  assert.equal(head.ok, false);
  assert.match(head.message, /HEAD commit could not be determined/u);
  assert.equal(result.report.checks.some((check) => check.id === "verify-evidence" || check.id === "security-evidence"), false);
});

// ---------------------------------------------------------------------------
// D3 -- subjectSha256 equality against the real pipeline-state.mjs CLI
// ---------------------------------------------------------------------------

test("D3: preparePushSubject() matches the real `pipeline-state.mjs prepare-push-subject` CLI", () => {
  const args = { dir: REPO_ROOT, by: "nva-push-prepare-d3-check", remote: "origin", destination: "refs/heads/main" };
  const inProcess = preparePushSubject(args);
  assert.equal(inProcess.ok, true, `preparePushSubject failed: ${inProcess.raw}`);

  const spawned = spawnSync(
    process.execPath,
    ["plugins/pipeline-core/scripts/pipeline-state.mjs", "prepare-push-subject",
      "--by", args.by, "--remote", args.remote, "--destination", args.destination],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(spawned.status, 0, `CLI subprocess failed: ${spawned.stderr}`);
  const cliValue = JSON.parse(spawned.stdout);

  assert.equal(inProcess.value.subjectSha256, cliValue.subjectSha256);
  assert.match(inProcess.value.subjectSha256, /^[0-9a-f]{64,}$/);
});

// ---------------------------------------------------------------------------
// NVA-PUSHFOLD-1 -- `approve-push` (pipeline-state.mjs) writes its trailing
// `pushApproval.lastApproved` record strictly AFTER the signed subject was
// computed, so that write can never be part of the commit it records
// (backlog/items/2026-08-26-push-approval-record-always-trails-the-signed-commit.md).
// This section proves (1) the upfront `pendingAuditWrite` hint is present the
// moment approve-push succeeds, on a REAL repo, via a REAL (chat-mode, no key
// ceremony) approve-push call -- not a reproduction of pipeline-state.mjs's own
// logic -- and (2) `foldPendingPushApprovalWrite()` folds that trailing write
// into a commit at the start of the next push-prepare run and clears the hint,
// never leaving it stale. `pipeline-state.test.mjs` is TP-protected (no
// in-session edit route), so this is the only place this repo can add coverage
// for `approve-push`'s new `pendingAuditWrite` field.
// ---------------------------------------------------------------------------

function gitAtFold(root, ...args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

/** A real git repo with a committed baseline state file and threat model, chat-mode gate. */
function foldFixtureRepo({ humanApproval = null, pushApproval = "chat" } = {}) {
  const root = mkdtempSync(join(SCRATCH, "push-prepare-fold-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  gitAtFold(root, "init", "-q", "-b", "main");
  gitAtFold(root, "config", "user.email", "po@example.invalid");
  gitAtFold(root, "config", "user.name", "PO");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
  }, null, 2));
  writeFileSync(join(root, "pipeline.user.yaml"), [
    "schema: pipeline.user.v3",
    "gates:",
    ...(humanApproval === null ? [] : [`  human_approval: ${humanApproval}`]),
    `  push_approval: ${pushApproval}`,
    "",
  ].join("\n"));
  assert.equal(runPipelineState(["materialize-push-threat-model"], { dir: root }), 0, "fixture setup: materialize-push-threat-model must succeed");
  gitAtFold(root, "add", "-A");
  gitAtFold(root, "commit", "-q", "-m", "initial");
  return root;
}

test("NVA-PUSHFOLD-1: bugfix discipline -- the CURRENT gap (red) demonstrated on a real repo, then fixed (green)", () => {
  const root = foldFixtureRepo();
  const deps = { dir: root };
  const target = ["--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"];

  // A real, in-process chat-mode approve-push: first call only issues the challenge.
  const challengeCall = runPipelineState(["approve-push", ...target], deps);
  assert.equal(challengeCall, 1, "first chat-mode call must only issue a PO-CHALLENGE");
  const pendingState = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  const code = pendingState.pendingPushChallenge.code;

  // The confirming (attended) call actually records the approval.
  const confirmedCall = runPipelineState(["approve-push", ...target], { ...deps, isattyFn: () => true, readLineFn: () => code });
  assert.equal(confirmedCall, 0, "an attended confirming call must succeed");

  // Part 2 (upfront hint): present and readable in immediately-visible (uncommitted) state,
  // the moment approve-push succeeds -- before anything folds it into a commit.
  const trailing = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  assert.equal(trailing.pushApproval.lastApproved.pendingAuditWrite, true,
    "approve-push must stamp the upfront pendingAuditWrite hint onto its own write");

  // RED: this is the exact structural gap the backlog item names -- the trailing write
  // leaves push-prepare's own precondition failing, with nothing folding it in yet.
  const beforeFold = checkWorkingTreeClean(root);
  assert.equal(beforeFold.ok, false, "before the fix runs, the trailing write leaves the tree dirty");

  // NVA-CF-PUSHFOLD (DoD b): approve-push's own forCommit is bound to the CURRENT HEAD -- the
  // push has not happened yet. Folding now would move HEAD past forCommit and void the
  // approval (docs/push-release-flow.md: "Commit nothing between approve-push and the push").
  // The fix refuses to fold in exactly this window.
  const foldWhileOutstanding = foldPendingPushApprovalWrite(root);
  assert.equal(foldWhileOutstanding.folded, false, "must not fold while the approval is still outstanding for HEAD");
  assert.equal(foldWhileOutstanding.reason, "approval-outstanding");
  assert.equal(checkWorkingTreeClean(root).ok, false, "the tree must remain dirty -- nothing was committed while blocked");
  const stillPending = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  assert.equal(stillPending.pushApproval.lastApproved.pendingAuditWrite, true, "the hint must remain true -- untouched while blocked");

  // Simulate the push having actually happened and HEAD having since moved on (a later,
  // unrelated commit) -- this is the shape a LATER push-prepare run actually finds.
  writeFileSync(join(root, "unrelated.txt"), "later work\n");
  gitAtFold(root, "add", "--", "unrelated.txt");
  gitAtFold(root, "commit", "-q", "-m", "later, unrelated work");

  // GREEN: now that HEAD has moved past forCommit, foldPendingPushApprovalWrite() (this fix)
  // folds the still-pending write in and clears the hint.
  const fold = foldPendingPushApprovalWrite(root);
  assert.equal(fold.folded, true, `expected a successful fold: ${JSON.stringify(fold)}`);
  const afterFold = checkWorkingTreeClean(root);
  assert.equal(afterFold.ok, true, "after the fix runs, the tree is clean again");

  const commitSubject = gitAtFold(root, "log", "-1", "--pretty=%s");
  assert.match(commitSubject.stdout, /fold pending push-approval record/);
  const commitBody = gitAtFold(root, "log", "-1", "--pretty=%B");
  assert.match(commitBody.stdout, /AI-Assisted: true/, "NVA-CF-PUSHFOLD (DoD c): the auto-commit must carry the AI-Assisted trailer");
  assert.match(commitBody.stdout, /Dispatch: stage-0 \(elephant\)/, "NVA-CF-PUSHFOLD (DoD c): the auto-commit must carry a Dispatch trailer");
  const committedState = JSON.parse(gitAtFold(root, "show", "HEAD:project/pipeline-state.json").stdout);
  assert.equal(committedState.pushApproval.lastApproved.pendingAuditWrite, false,
    "the hint must be cleared to false the moment it is actually committed -- never stale once folded");
  assert.equal(committedState.pushApproval.lastApproved.criticalProofWaiver.mode, "chat",
    "the rest of the approval record must survive the fold unchanged");
});

test("NVA-PUSHFOLD-1: pushPrepareReport folds the pending write in at the START, before working-tree-clean is evaluated", () => {
  const root = foldFixtureRepo();
  const priorCommit = gitAtFold(root, "rev-parse", "HEAD").stdout.trim();
  const baseline = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  // Advance HEAD past the commit the approval is bound to -- NVA-CF-PUSHFOLD (DoD b): a fold
  // must never run while forCommit still equals the CURRENT HEAD, so this fixture simulates
  // the push having already happened and HEAD having since moved on (a later, unrelated
  // commit), rather than the ambiguous still-outstanding-for-HEAD shape.
  writeFileSync(join(root, "unrelated.txt"), "later work\n");
  gitAtFold(root, "add", "--", "unrelated.txt");
  gitAtFold(root, "commit", "-q", "-m", "later, unrelated work");
  // Simulate the exact post-approve-push dirty shape directly, without re-running the
  // whole chat-mode ceremony (already covered by the test above) -- an uncommitted
  // pushApproval.lastApproved write with the hint still true, bound to a commit that is no
  // longer HEAD.
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    ...baseline,
    pushApproval: { lastApproved: { approvedBy: "PO", forCommit: priorCommit, remote: "origin", destination: "refs/heads/main", pendingAuditWrite: true } },
  }, null, 2));
  assert.equal(checkWorkingTreeClean(root).ok, false, "fixture must start dirty");

  const result = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], { dir: root });
  const workingTreeCheck = result.report.checks.find((check) => check.id === "working-tree-clean");
  assert.equal(workingTreeCheck.ok, true, "the fold must run before this check, so it never sees the trailing write as dirty");
  assert.equal(checkWorkingTreeClean(root).ok, true, "the fold must have actually committed the pending write");
});

test("foldPendingPushApprovalWrite: leaves the tree alone when another file is ALSO dirty (never silently absorbs unrelated WIP)", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n M some/other/file.mjs\n",
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "other-dirty-paths");
  assert.equal(calls.length, 0, "must never shell out to git add/commit when other files are also dirty");
});

test("foldPendingPushApprovalWrite: no-op on a clean tree (ordinary case unchanged)", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => "",
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "clean");
  assert.equal(calls.length, 0, "must never shell out to git when there is nothing to fold");
});

test("foldPendingPushApprovalWrite: a dirty path that is NOT the state file is left alone", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M some/unrelated/file.mjs\n",
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "other-dirty-paths");
  assert.equal(calls.length, 0);
});

// ---------------------------------------------------------------------------
// NVA-CF-PUSHFOLD -- hermetic unit coverage (injected deps, no real git repo) for the two
// narrower gates: the state file being the SOLE dirty path is necessary but not sufficient.
// ---------------------------------------------------------------------------

test("foldPendingPushApprovalWrite (DoD a): state file dirty for a reason OTHER than a pending fold is never auto-committed (pendingAuditWrite absent)", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "x" } }),
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "not-pending");
  assert.equal(calls.length, 0, "must never shell out to git add/commit for an operator's own unrelated state-file edit");
});

test("foldPendingPushApprovalWrite (DoD a): pendingAuditWrite explicitly false is also never auto-committed", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: false, forCommit: "deadbeef" } } }),
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "not-pending");
  assert.equal(calls.length, 0);
});

test("foldPendingPushApprovalWrite (DoD b): a live approval (forCommit === HEAD) blocks the fold entirely", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: true, forCommit: HEAD } } }),
    gitHead: () => HEAD,
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "approval-outstanding");
  assert.equal(calls.length, 0, "must never shell out to git add/commit while the approval is still outstanding for HEAD");
});

test("foldPendingPushApprovalWrite: HEAD unavailable -> refuses to fold rather than guessing", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: true, forCommit: "0".repeat(40) } } }),
    gitHead: () => null,
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, false);
  assert.equal(result.reason, "head-unavailable");
  assert.equal(calls.length, 0);
});

test("foldPendingPushApprovalWrite (DoD c): forCommit different from HEAD -> folds, commit message carries both AI-Assisted and Dispatch trailers", () => {
  const calls = [];
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: true, forCommit: "0".repeat(40) } } }),
    gitHead: () => HEAD,
    writeFile: () => {},
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
  });
  assert.equal(result.folded, true, `expected a successful fold: ${JSON.stringify(result)}`);
  assert.equal(calls.length, 2, "expects exactly a git add call and a git commit call");
  const commitCall = calls.find((call) => call[1].includes("commit"));
  assert.ok(commitCall, "expected a git commit invocation");
  const commitArgv = commitCall[1];
  const message = commitArgv[commitArgv.indexOf("-m") + 1];
  assert.match(message, /AI-Assisted: true/);
  assert.match(message, /Dispatch: stage-0 \(elephant\)/);
});

test("foldPendingPushApprovalWrite: accepts EPERM only after a zero status for both git writes", () => {
  const calls = [];
  const eperm = Object.assign(new Error("sandbox transport completed late"), { code: "EPERM" });
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, {
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: true, forCommit: "0".repeat(40) } } }),
    gitHead: () => HEAD,
    writeFile: () => {},
    spawn: (...args) => {
      calls.push(args);
      return calls.length === 1
        ? { status: 0, stdout: " M project/pipeline-state.json\n", error: eperm }
        : { status: 0, error: eperm };
    },
  });
  assert.equal(result.folded, true);
  assert.equal(calls.length, 3);
});

test("foldPendingPushApprovalWrite: non-zero or status-less git write remains fail-closed", () => {
  for (const [result, reason] of [[{ status: 1 }, "add-failed"], [{}, "add-failed"]]) {
    const outcome = foldPendingPushApprovalWrite(FIXTURE_DIR, {
      gitStatus: () => " M project/pipeline-state.json\n",
      readFile: () => JSON.stringify({ pushApproval: { lastApproved: { pendingAuditWrite: true, forCommit: "0".repeat(40) } } }),
      gitHead: () => HEAD,
      writeFile: () => {},
      spawn: () => result,
    });
    assert.equal(outcome.reason, reason);
  }
  for (const result of [{ status: 1, stdout: "" }, { stdout: "" }]) {
    const outcome = foldPendingPushApprovalWrite(FIXTURE_DIR, { spawn: () => result });
    assert.equal(outcome.reason, "status-unavailable");
  }
});

// ---------------------------------------------------------------------------
// D161 -- the push-approval record is folded at push close. `approve-push` writes
// its trailing record after the signed subject, so right after the push it still
// names HEAD as `forCommit` and gate 2 above refuses it. `push-prepare.mjs --close`
// (the `close` option) admits exactly that shape, and only when the remote
// provably holds `forCommit` at the recorded destination. The remote read is an
// injected seam (`deps.remoteCommit`); a remote-tracking ref is never evidence.
// ---------------------------------------------------------------------------

const D161_OTHER = "2".repeat(40);

function d161Fixture(overrides = {}, recordExtra = {}) {
  const calls = [];
  const writes = [];
  const reads = [];
  const record = { pendingAuditWrite: true, forCommit: HEAD, remote: "origin", destination: "refs/heads/main", approvedBy: "PO", ...recordExtra };
  const deps = {
    gitStatus: () => " M project/pipeline-state.json\n",
    readFile: () => JSON.stringify({ pushApproval: { lastApproved: record } }),
    gitHead: () => HEAD,
    writeFile: (...args) => { writes.push(args); },
    spawn: (...args) => { calls.push(args); return { status: 0 }; },
    remoteCommit: (dir, remote, destination) => { reads.push([remote, destination]); return HEAD; },
    ...overrides,
  };
  return { deps, calls, writes, reads };
}

test("D161 (a): close option with forCommit === HEAD and a landed push folds, one commit with the existing message shape", () => {
  const { deps, calls, writes, reads } = d161Fixture();
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, deps, { close: true });
  assert.equal(result.folded, true, `expected a successful fold: ${JSON.stringify(result)}`);
  assert.deepEqual(reads, [["origin", "refs/heads/main"]], "the remote is read for the record's own remote and destination");
  assert.equal(writes.length, 1);
  assert.equal(JSON.parse(writes[0][1]).pushApproval.lastApproved.pendingAuditWrite, false, "the hint is cleared when folded");
  assert.equal(calls.length, 2, "exactly one git add and one git commit");
  const message = calls[1][1][calls[1][1].indexOf("-m") + 1];
  assert.match(message, /^chore\(pipeline-state\): fold pending push-approval record\n/);
  assert.match(message, /AI-Assisted: true/);
  assert.match(message, /Dispatch: stage-0 \(elephant\)/);
});

test("D161 (b): a remote that does not hold forCommit refuses and writes nothing", () => {
  for (const [label, remoteCommit, reason] of [
    ["another commit", () => D161_OTHER, "approval-outstanding"],
    ["no such ref", () => null, "landing-unverified"],
    ["read throws", () => { throw new Error("network down"); }, "landing-unverified"],
  ]) {
    const { deps, calls, writes } = d161Fixture({ remoteCommit });
    const result = foldPendingPushApprovalWrite(FIXTURE_DIR, deps, { close: true });
    assert.equal(result.folded, false, label);
    assert.equal(result.reason, reason, label);
    assert.equal(writes.length, 0, `${label}: nothing written`);
    assert.equal(calls.length, 0, `${label}: no git add or commit`);
  }
});

test("D161 (b): a record without a usable remote or destination cannot be verified and refuses", () => {
  for (const extra of [{ remote: undefined }, { destination: "main" }, { remote: "--upload-pack=x" }]) {
    const { deps, calls, writes, reads } = d161Fixture({}, extra);
    const result = foldPendingPushApprovalWrite(FIXTURE_DIR, deps, { close: true });
    assert.equal(result.folded, false);
    assert.equal(result.reason, "landing-unverified");
    assert.equal(reads.length + writes.length + calls.length, 0);
  }
});

test("D161 (c): without the close option the behaviour is today's, and the remote is never read", () => {
  const { deps, calls, writes, reads } = d161Fixture();
  for (const options of [undefined, {}, { close: false }]) {
    const result = options === undefined
      ? foldPendingPushApprovalWrite(FIXTURE_DIR, deps)
      : foldPendingPushApprovalWrite(FIXTURE_DIR, deps, options);
    assert.deepEqual(result, { folded: false, reason: "approval-outstanding" });
  }
  assert.equal(reads.length + writes.length + calls.length, 0);
});

test("D161 (c): with the close option a forCommit that is not HEAD folds as today, with no remote read", () => {
  const { deps, calls, reads } = d161Fixture({ gitHead: () => D161_OTHER });
  const result = foldPendingPushApprovalWrite(FIXTURE_DIR, deps, { close: true });
  assert.equal(result.folded, true);
  assert.equal(reads.length, 0);
  assert.equal(calls.length, 2);
});

test("D161 (c): the close option does not loosen the other gates", () => {
  const dirty = d161Fixture({ gitStatus: () => " M project/pipeline-state.json\n M other.txt\n" });
  assert.equal(foldPendingPushApprovalWrite(FIXTURE_DIR, dirty.deps, { close: true }).reason, "other-dirty-paths");
  const notPending = d161Fixture({}, { pendingAuditWrite: false });
  assert.equal(foldPendingPushApprovalWrite(FIXTURE_DIR, notPending.deps, { close: true }).reason, "not-pending");
  const noHead = d161Fixture({ gitHead: () => null });
  assert.equal(foldPendingPushApprovalWrite(FIXTURE_DIR, noHead.deps, { close: true }).reason, "head-unavailable");
  for (const fixture of [dirty, notPending, noHead]) assert.equal(fixture.reads.length + fixture.calls.length, 0);
});

/** A fixture repo plus a local bare remote named origin; the state file is left in the post-approve-push shape for HEAD. */
function d161RealRepo({ pushed }) {
  const root = foldFixtureRepo();
  const bare = mkdtempSync(join(SCRATCH, "push-prepare-d161-bare-"));
  after(() => rmSync(bare, { recursive: true, force: true }));
  gitAtFold(bare, "init", "-q", "--bare");
  gitAtFold(root, "remote", "add", "origin", bare);
  if (pushed) assert.equal(gitAtFold(root, "push", "-q", "origin", "HEAD:refs/heads/main").status, 0);
  const head = gitAtFold(root, "rev-parse", "HEAD").stdout.trim();
  const statePathAbs = join(root, "project", "pipeline-state.json");
  const baseline = JSON.parse(readFileSync(statePathAbs, "utf8"));
  writeFileSync(statePathAbs, JSON.stringify({
    ...baseline,
    pushApproval: { lastApproved: { approvedBy: "PO", forCommit: head, remote: "origin", destination: "refs/heads/main", pendingAuditWrite: true } },
  }, null, 2));
  return { root, head };
}

function d161RunCli(root, argv) {
  const script = fileURLToPath(new URL("./push-prepare.mjs", import.meta.url));
  return spawnSync(process.execPath, [script, ...argv], {
    cwd: root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
}

// QG-04 restatement (C19-G5): the close report now carries the additive typed `runbook` link of the push path. Every
// pre-existing field is still compared exactly; the link is checked for its own shape and stripped before that comparison.
function d161CloseReportWithoutRunbook(stdout) {
  const { runbook, ...rest } = JSON.parse(stdout);
  assert.equal(runbook.path, "runbooks/push-path.v1.json");
  assert.equal(runbook.step, "layer-5c");
  assert.match(runbook.digest, /^[0-9a-f]{64}$/u);
  return rest;
}

test("D161 (d): push-prepare.mjs --close folds right after a landed push and leaves the tree clean", () => {
  const { root, head } = d161RealRepo({ pushed: true });
  const run = d161RunCli(root, ["--close"]);
  assert.equal(run.status, 0, run.stderr);
  const printed = d161CloseReportWithoutRunbook(run.stdout);
  assert.deepEqual(printed, { schema: "pipeline.push-close-report.v1", folded: true, reason: null });
  assert.equal(run.stdout.trim().split("\n").length, 1, "one JSON result");
  assert.equal(checkWorkingTreeClean(root).ok, true);
  assert.equal(gitAtFold(root, "rev-list", "--count", `${head}..HEAD`).stdout.trim(), "1", "exactly one fold commit on top of the signed commit");
  const committed = JSON.parse(gitAtFold(root, "show", "HEAD:project/pipeline-state.json").stdout);
  assert.equal(committed.pushApproval.lastApproved.pendingAuditWrite, false);
  assert.equal(committed.pushApproval.lastApproved.forCommit, head);
});

test("D161 (d): --close refuses when the push did not land, and with a dirty tree beyond the state file", () => {
  const unpushed = d161RealRepo({ pushed: false });
  const refused = d161RunCli(unpushed.root, ["--close"]);
  assert.notEqual(refused.status, 0);
  assert.deepEqual(d161CloseReportWithoutRunbook(refused.stdout), { schema: "pipeline.push-close-report.v1", folded: false, reason: "landing-unverified" });
  assert.equal(checkWorkingTreeClean(unpushed.root).ok, false, "nothing was committed");

  const pushed = d161RealRepo({ pushed: true });
  writeFileSync(join(pushed.root, "other.txt"), "dirty\n");
  gitAtFold(pushed.root, "add", "--", "other.txt");
  const dirty = d161RunCli(pushed.root, ["--close"]);
  assert.notEqual(dirty.status, 0);
  assert.deepEqual(d161CloseReportWithoutRunbook(dirty.stdout), { schema: "pipeline.push-close-report.v1", folded: false, reason: "other-dirty-paths" });
});

test("D161 (d): the default remoteCommit read is exact-match, hex-checked and fail-closed", () => {
  const { root, head } = d161RealRepo({ pushed: true });
  assert.equal(pushPrepareModule.remoteCommit(root, "origin", "refs/heads/main"), head);
  assert.equal(pushPrepareModule.remoteCommit(root, "origin", "refs/heads/absent"), null);
  assert.equal(pushPrepareModule.remoteCommit(root, "no-such-remote", "refs/heads/main"), null);
  assert.equal(pushPrepareModule.remoteCommit(root, "--upload-pack=x", "refs/heads/main"), null);
  assert.equal(pushPrepareModule.remoteCommit(root, "origin", "main"), null);
});

// ---------------------------------------------------------------------------
// PF-31/PF-36/PF-40 (D56 (2)): the Pipeline's own dirty files are named with the one command that commits them
// ---------------------------------------------------------------------------

test("PF-31: a tree dirty only with the slice queue or the override log names commit-pipeline-owned; any other change keeps the plain remedy", () => {
  const owned = checkWorkingTreeClean(FIXTURE_DIR, { gitStatus: () => "?? specs/unit/slice-queue.json\n M project/guard-override.log.jsonl" });
  assert.equal(owned.ok, false);
  assert.match(owned.remedy, /commit-pipeline-owned\.mjs --root /u);
  assert.match(owned.remedy, /specs\/unit\/slice-queue\.json, project\/guard-override\.log\.jsonl/u);
  const mixed = checkWorkingTreeClean(FIXTURE_DIR, { gitStatus: () => "?? specs/unit/slice-queue.json\n M src/app.mjs" });
  assert.match(mixed.remedy, /commit or stash/u);
  assert.equal(classifyDirtyTree("M project/pipeline-state.json").others[0], "project/pipeline-state.json", "a trimmed first line still yields the full path");
});

test("PF-36: commit-pipeline-owned commits exactly the Pipeline's own files and refuses when anything else is dirty", () => {
  const root = mkdtempSync(join(tmpdir(), "commit-pipeline-owned-"));
  const config = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"];
  try {
    const git = (...args) => spawnSync("git", ["-C", root, ...config, ...args], { encoding: "utf8" });
    assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
    assert.equal(git("commit", "--allow-empty", "-q", "-m", "base").status, 0);
    mkdirSync(join(root, "specs/unit"), { recursive: true });
    writeFileSync(join(root, "specs/unit/slice-queue.json"), "{}\n");
    // A TRACKED foreign change refuses; an untracked foreign file is left alone and listed (w231, asserted below).
    writeFileSync(join(root, "other.txt"), "x\n");
    assert.equal(git("add", "other.txt").status, 0);
    assert.equal(git("commit", "-q", "-m", "track other").status, 0);
    writeFileSync(join(root, "other.txt"), "changed\n");
    const run = (...argv) => commitPipelineOwned(argv, { spawn: (command, args, options) => spawnSync(command, [args[0], args[1], ...config, ...args.slice(2)], options) });
    const refused = run("--root", root, "--human");
    assert.equal(refused.code, "CPO-FOREIGN-CHANGES"); assert.deepEqual(refused.others, ["other.txt"]);
    assert.equal(git("checkout", "--", "other.txt").status, 0);
    writeFileSync(join(root, "loose.txt"), "y\n");
    const loose = run("--root", root, "--human", "--dry-run");
    assert.equal(loose.status, "dry-run", JSON.stringify(loose)); assert.deepEqual(loose.untouched, ["loose.txt"], "an untracked foreign file is listed, not committed");
    rmSync(join(root, "loose.txt"));
    assert.equal(run("--root", root, "--human", "--dry-run").status, "dry-run");
    const committed = run("--root", root, "--human");
    assert.equal(committed.status, "committed", JSON.stringify(committed)); assert.deepEqual(committed.owned, ["specs/unit/slice-queue.json"]);
    assert.equal(git("status", "--porcelain").stdout, ""); assert.doesNotMatch(git("log", "-1", "--format=%B").stdout, /AI-Assisted|Dispatch:/u, "--human: no provenance trailers");
    assert.equal(run("--root", root, "--agent").status, "nothing-to-commit"); writeFileSync(join(root, "specs/unit/slice-queue.json"), "{\"next\":1}\n");
    assert.equal(run("--root", root, "--agent").status, "committed"); assert.match(git("log", "-1", "--format=%B").stdout, /\n\nAI-Assisted: true\nDispatch: stage-0 \(elephant\)\n/u);
    for (const argv of [[], ["--root", root], ["--root", root, "--agent", "--human"], ["--root", root, "--agent", "--agent"]]) assert.equal(run(...argv).code, "CPO-ARGS", `neither flag, both or a repeat is refused: ${argv.length}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// D4a (candidate 19): with an active push approval the threat model must be present AND usable before a push candidate is issued.
test("D4a: checkPushThreatModel on a real project refuses a missing or empty model when the push approval is active, with the code and the repair", () => {
  const manifest = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n";
  const make = (withManifest, model) => {
    const root = mkdtempSync(join(tmpdir(), "d4a-pp-"));
    if (withManifest) { mkdirSync(join(root, ".claude"), { recursive: true }); writeFileSync(join(root, ".claude", "pipeline.yaml"), manifest); }
    if (model !== null) { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, "project", "push-threat-model.md"), model); }
    return root;
  };
  const roots = [make(true, null), make(true, ""), make(true, "# Threat model\n\nbound\n"), make(false, ""), make(false, null)];
  try {
    const [missing, empty, present, inactiveEmpty, inactiveMissing] = roots.map((root) => checkPushThreatModel(root));
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "PUSH-THREAT-MODEL-MISSING");
    assert.match(missing.remedy, /materialize-push-threat-model/u);
    assert.equal(empty.ok, false);
    assert.equal(empty.code, "PUSH-THREAT-MODEL-EMPTY");
    assert.match(empty.message, /empty/u);
    assert.equal(present.ok, true);
    assert.equal(inactiveEmpty.ok, true, "no active push approval: an existing file passes exactly as before");
    assert.equal(inactiveMissing.ok, false, "no active push approval: a missing file still fails exactly as before");
    assert.equal(inactiveMissing.code, undefined);
    assert.match(inactiveMissing.remedy, /materialize-push-threat-model/u);
  } finally { for (const root of roots) rmSync(root, { recursive: true, force: true }); }
});

// AC-108 (closest accepted criterion): the governed queue's working copy lives under the Git common directory; push-prepare exports it to the tracked handover path.
test("AC-108: push-prepare exports the governed queue's working copy to its handover path and commits exactly that path with the trailer pair, only on an otherwise clean tree", () => {
  const root = foldFixtureRepo();
  const location = sliceQueueLocation({ root, planDir: "specs/sprint-nova-epic" });
  const queue = Buffer.from(`${JSON.stringify({ schema: "pipeline.slice-queue.v2", feature: "sprint-nova-epic", slices: [] }, null, 2)}\n`);
  writeWorkingQueue(location, queue, null);
  assert.equal(gitAtFold(root, "status", "--porcelain").stdout, "", "a working copy under the Git common directory never dirties the tree");
  // another dirty path: nothing is exported, nothing is committed
  writeFileSync(join(root, "unrelated.txt"), "wip\n");
  const head = gitAtFold(root, "rev-parse", "HEAD").stdout;
  assert.deepEqual(exportGovernedQueueHandover(root), { exported: false, reason: "other-dirty-paths" });
  assert.equal(gitAtFold(root, "rev-parse", "HEAD").stdout, head);
  rmSync(join(root, "unrelated.txt"));
  // clean tree: exported and committed
  const result = exportGovernedQueueHandover(root);
  assert.deepEqual(result, { exported: true, path: "specs/sprint-nova-epic/slice-queue.json" });
  assert.deepEqual(readFileSync(join(root, "specs/sprint-nova-epic/slice-queue.json")), queue, "the handover copy is the working bytes, byte-identical");
  assert.equal(gitAtFold(root, "show", "--name-only", "--format=", "HEAD").stdout.trim(), "specs/sprint-nova-epic/slice-queue.json", "exactly that path is committed");
  const message = gitAtFold(root, "log", "-1", "--format=%B").stdout;
  assert.match(message, /^AI-Assisted: true$/mu);
  assert.match(message, /^Dispatch: stage-0 \(elephant\)$/mu);
  assert.equal(gitAtFold(root, "status", "--porcelain").stdout, "");
  // nothing left to export
  assert.equal(exportGovernedQueueHandover(root).exported, false);
  // a handover copy another machine changed is never overwritten by an export
  const theirs = Buffer.from(`${JSON.stringify({ schema: "pipeline.slice-queue.v2", feature: "sprint-nova-epic", slices: [], note: "theirs" }, null, 2)}\n`);
  writeFileSync(join(root, "specs/sprint-nova-epic/slice-queue.json"), theirs);
  gitAtFold(root, "commit", "-q", "-am", "theirs");
  assert.equal(exportGovernedQueueHandover(root).exported, false);
  assert.deepEqual(readFileSync(join(root, "specs/sprint-nova-epic/slice-queue.json")), theirs);
});

test("AC-108: the export never runs while a recorded approval is outstanding for the current HEAD (a commit would void it)", () => {
  const root = foldFixtureRepo();
  const location = sliceQueueLocation({ root, planDir: "specs/sprint-nova-epic" });
  writeWorkingQueue(location, Buffer.from(`${JSON.stringify({ schema: "pipeline.slice-queue.v2", feature: "sprint-nova-epic", slices: [] }, null, 2)}\n`), null);
  const head = gitAtFold(root, "rev-parse", "HEAD").stdout.trim();
  const outstanding = { readState: () => ({ status: "ok", state: { activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md" }, pushApproval: { lastApproved: { forCommit: head } } } }) };
  assert.deepEqual(exportGovernedQueueHandover(root, outstanding), { exported: false, reason: "approval-outstanding" });
  assert.equal(gitAtFold(root, "rev-parse", "HEAD").stdout.trim(), head);
});

// C75 AB (Claude 070_15 V2; PO tile 2026-12-03; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): a dismissal receipt the signed acceptance does not cover is named as an open item before the push, never as accepted.
test("C75 AB: the push report names an undecided dismissal receipt as an open item (notice, not a refusal) and names nothing once an acceptance of this project decided it", async () => {
  const receipt = await import("../lib/security-triage-receipt.mjs");
  const { acceptanceDecisionDigest, writeAcceptanceRecord } = await import("../lib/close-acceptance-record.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-push-"));
  try {
    for (const args of [["init", "-q", "-b", "main"], ["remote", "add", "origin", "https://example.invalid/project.git"]]) assert.equal(spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }).status, 0);
    mkdirSync(join(root, "project"), { recursive: true }); mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "p", repositoryMode: "remote-tracked" }));
    const finding = { tool: "semgrep", rule: "pipeline-default-dom-sink", severity: "high", path: "src/a.js", line: 3 };
    writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings: [finding], execution: null }));
    const [written] = receipt.recordTriageReceipts({ root, findingIds: [receipt.securityFindingId(finding)], decision: "accepted-with-reason", reason: "bound parameters" });
    const prepare = () => pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: root }), { foldPendingApprovalWrite: false });
    const open = prepare();
    assert.equal(open.report.ready, true, "a notice is never a refusal");
    const [notice] = open.report.notices.filter((entry) => entry.code === "SECURITY-TRIAGE-NOT-DECIDED");
    assert.ok(notice, JSON.stringify(open.report.notices));
    assert.ok(notice.message.includes(written.findingId) && notice.message.includes("pipeline-default-dom-sink") && notice.message.includes("src/a.js") && notice.message.includes("bound parameters"), notice.message);
    assert.match(notice.message, /open item[\s\S]*not accepted/u);
    const record = { candidate: "a".repeat(40), answer: "yes, I accept", openChecks: ["any manual or real-device check of the product, which this close does not run"] };
    writeAcceptanceRecord({ root, featureId: "feature-abc", record });
    receipt.recordPoAcceptance({ root, featureId: "feature-abc", acceptanceSha256: acceptanceDecisionDigest({ basis: "attribution", ...record }), basis: "attribution", coveredLines: receipt.dismissalCheckLines(root) });
    assert.equal(prepare().report.notices?.some((entry) => entry.code === "SECURITY-TRIAGE-NOT-DECIDED") ?? false, false, "decided by the project's recorded acceptance");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// AC-108 (closest accepted criterion), CGR-19 (candidate 22): the calibrated repository mode is written once at onboarding and nothing read it, so a
// project that says local-only was pushed. The report now names one notice; it is advice: ready does not move, nothing is written, nothing is refused.
test("CGR-19: a calibrated local-only mode against a configured push remote is named once with the sanctioned correction; nothing is written or refused", () => {
  const root = mkdtempSync(join(tmpdir(), "cgr19-"));
  try {
    for (const args of [["init", "-q", "-b", "main"], ["remote", "add", "origin", "https://example.invalid/project.git"]]) {
      assert.equal(spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }).status, 0);
    }
    mkdirSync(join(root, "project"), { recursive: true });
    const calibrationPath = join(root, "project", "pipeline.json");
    const argv = (remote) => ["--by", "tester", "--remote", remote, "--destination", "refs/heads/main"];
    const prepare = (remote = "origin") => pushPrepareReport(argv(remote), readyDeps({ dir: root }), { foldPendingApprovalWrite: false });
    const tree = () => spawnSync("git", ["-C", root, "status", "--porcelain=v1", "--untracked-files=all"], { encoding: "utf8" }).stdout;

    writeFileSync(calibrationPath, `${JSON.stringify({ project: "p", repositoryMode: "local-only" }, null, 2)}\r\n`);
    const treeBefore = tree();
    const bytesBefore = readFileSync(calibrationPath);
    const mismatch = prepare();
    assert.equal(mismatch.report.ready, true, "a notice is never a refusal");
    assert.equal(mismatch.report.notices.length, 1);
    const [notice] = mismatch.report.notices;
    assert.equal(notice.code, "PUSH-REPOSITORY-MODE-MISMATCH");
    assert.match(notice.message, /local-only/u);
    assert.match(notice.message, /"origin"/u, "names the real push target");
    assert.match(notice.message, /refs\/heads\/main/u);
    assert.match(notice.message, /"remote-tracked"/u, "names the value the calibration is corrected to");
    assert.match(notice.message, /project\/pipeline\.json/u, "names the file that holds it");
    // QG-04, restated in place (C22B, CGR-19 PO decision): these two pins said "there is no verb, go through a guard override". There IS now one
    // narrow command, so the notice must name it exactly and keep the signed override only for every other change. Same subject, same strength.
    assert.match(notice.message, /node <plugin-root>\/scripts\/repository-mode-promote\.mjs --root <project-root> --to remote-tracked/u, "names the one narrow command, exactly");
    assert.match(notice.message, /override/u, "still names the signed guard-override route for every other change to the calibration");
    assert.doesNotMatch(notice.message, /no verb|no sanctioned writer/u, "no longer claims there is no writer for this field");
    assert.deepEqual(readFileSync(calibrationPath), bytesBefore, "the calibration (CRLF included) is untouched");
    assert.equal(tree(), treeBefore, "nothing was written into the tree by the report");

    writeFileSync(calibrationPath, JSON.stringify({ project: "p", repositoryMode: "remote-tracked" }));
    assert.equal(Object.hasOwn(prepare().report, "notices"), false, "a matching mode adds no notice");
    writeFileSync(calibrationPath, JSON.stringify({ project: "p" }));
    assert.equal(Object.hasOwn(prepare().report, "notices"), false, "an absent mode reads remote-tracked, as everywhere else");
    writeFileSync(calibrationPath, JSON.stringify({ project: "p", repositoryMode: "local-only" }));
    assert.equal(Object.hasOwn(prepare("nowhere").report, "notices"), false, "a remote this repository does not have cannot be compared, so no notice");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C28-ONBOARDING-QUESTIONS (AC-108), friction 4 (PO decision 2026-11-10): the first push setup that finds a remote under local-only OFFERS the switch as its
// own agent step (no signature) and the push continues in the same feature. It used to say "leave it for the next feature": the promotion commit ended the
// Critic carry. The carry now admits that exact one-token change (lib/critic-evidence-carry.mjs), so the notice carries the typed action and the way on.
test("C28-ONBOARDING-QUESTIONS: the repository-mode notice offers the switch as an agent step without a signature and continues the push in the same feature", () => {
  const root = mkdtempSync(join(tmpdir(), "c28-mode-"));
  try {
    for (const args of [["init", "-q", "-b", "main"], ["remote", "add", "origin", "https://example.invalid/project.git"]]) {
      assert.equal(spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }).status, 0);
    }
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: "p", repositoryMode: "local-only" }, null, 2)}\n`);
    const report = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: root }), { foldPendingApprovalWrite: false }).report;
    const [notice] = report.notices;
    assert.equal(notice.code, "PUSH-REPOSITORY-MODE-MISMATCH");
    assert.equal(notice.action.kind, "command");
    assert.equal(notice.action.executable, process.execPath);
    assert.equal(notice.action.argv[0].endsWith(join("scripts", "repository-mode-promote.mjs")), true);
    assert.deepEqual(notice.action.argv.slice(1), ["--root", root, "--to", "remote-tracked"]);
    assert.equal(notice.action.mutation, true);
    assert.equal(notice.action.requiresSignature, false, "an ordinary agent step, not a signed one");
    assert.equal(notice.action.requiresConfirmation, false);
    assert.equal(notice.action.recordedAs, "its own commit", "the step is recorded as its own commit");
    assert.equal(notice.then.length >= 3, true);
    assert.match(notice.then.join(" "), /own commit/u);
    assert.match(notice.then.join(" "), /Verify/u, "the Verify evidence is bound to the new HEAD, so it runs again");
    assert.match(notice.then.join(" "), /push-init/u);
    assert.match(notice.message, /same feature/u);
    assert.doesNotMatch(notice.message, /next feature|first commit of the next/u, "no longer deferred to the next feature");
    assert.match(notice.message, /Critic/u, "the Critic carry across this one commit is named");
    // QG-04 restated pins above stay true: the one narrow command and the signed route for every other change.
    assert.match(notice.message, /repository-mode-promote\.mjs --root <project-root> --to remote-tracked/u);
    assert.match(notice.message, /override/u);
    assert.equal(report.ready, true, "advice: ready does not move");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C71-N (W-T12; AC-264 closest accepted criterion): the push reader names the declared mode and the observed remote when they disagree, both ways.
test("C71-N-5: remote-tracked declared with no remote is named with both values; local-only with a remote carries the same two fields; nothing is written or refused", () => {
  const root = mkdtempSync(join(tmpdir(), "c71n-mode-"));
  try {
    assert.equal(spawnSync("git", ["-C", root, "init", "-q", "-b", "main"], { encoding: "utf8" }).status, 0);
    mkdirSync(join(root, "project"), { recursive: true });
    const calibrationPath = join(root, "project", "pipeline.json");
    const prepare = () => pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: root }), { foldPendingApprovalWrite: false });
    writeFileSync(calibrationPath, JSON.stringify({ project: "p", repositoryMode: "remote-tracked" }));
    const bytesBefore = readFileSync(calibrationPath);
    const noRemote = prepare();
    assert.equal(noRemote.report.ready, true, "a notice is never a refusal");
    const [notice] = noRemote.report.notices;
    assert.equal(notice.id, "repository-mode");
    assert.equal(notice.code, "PUSH-REPOSITORY-MODE-REMOTE-TRACKED-WITHOUT-REMOTE");
    assert.equal(notice.declaredRepositoryMode, "remote-tracked");
    assert.equal(notice.observedRemote, "none");
    assert.match(notice.message, /"remote-tracked"/u);
    assert.match(notice.message, /none/u);
    assert.match(notice.message, /repository-mode-promote\.mjs/u);
    assert.match(notice.message, /unavailable/u, "the promote command has no direction to local-only");
    assert.deepEqual(readFileSync(calibrationPath), bytesBefore, "the calibration is untouched");
    assert.equal(spawnSync("git", ["-C", root, "remote"], { encoding: "utf8" }).stdout.trim(), "", "no remote was added");

    writeFileSync(calibrationPath, JSON.stringify({ project: "p", repositoryMode: "local-only" }));
    assert.equal(Object.hasOwn(prepare().report, "notices"), false, "local-only with no remote agrees");
    assert.equal(spawnSync("git", ["-C", root, "remote", "add", "origin", "https://example.invalid/project.git"], { encoding: "utf8" }).status, 0);
    const [withRemote] = prepare().report.notices;
    assert.equal(withRemote.code, "PUSH-REPOSITORY-MODE-MISMATCH", "the existing refusal-free notice keeps its code");
    assert.equal(withRemote.declaredRepositoryMode, "local-only");
    assert.equal(withRemote.observedRemote, "origin");
    writeFileSync(calibrationPath, JSON.stringify({ project: "p", repositoryMode: "remote-tracked" }));
    assert.equal(Object.hasOwn(prepare().report, "notices"), false, "remote-tracked with a remote agrees");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// AC-108 (closest accepted criterion), CGR-18 / CGF-19: the unchanged shipped template passed the push threat-model gate; it is now named
// template-unchanged everywhere the gate result is shown, and blocks only in the critical profile (as a scanner that did not execute does).
test("CGF-19: an unchanged threat-model template is named template-unchanged in the check and the notices; it blocks only in the critical profile", () => {
  const template = readFileSync(join(REPO_ROOT, "plugins", "pipeline-core", "docs", "default-push-threat-model.md"), "utf8");
  const manifest = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n";
  const roots = [];
  const make = ({ model, stakes = null, withManifest = true }) => {
    const root = mkdtempSync(join(tmpdir(), "cgf19-"));
    roots.push(root);
    mkdirSync(join(root, "project"), { recursive: true });
    if (withManifest) { mkdirSync(join(root, ".claude"), { recursive: true }); writeFileSync(join(root, ".claude", "pipeline.yaml"), manifest); }
    writeFileSync(join(root, "project", "push-threat-model.md"), model);
    if (stakes !== null) writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "p", stakes }));
    return root;
  };
  try {
    const standard = checkPushThreatModel(make({ model: template, stakes: "standard" }));
    assert.equal(standard.ok, true, "outside the critical profile it is a named notice, not a refusal");
    assert.equal(standard.code, "template-unchanged");
    assert.match(standard.message, /template-unchanged/u);
    const crlf = checkPushThreatModel(make({ model: template.replace(/\n/gu, "\r\n") }));
    assert.equal(crlf.code, "template-unchanged", "a Windows checkout of the same template reads the same");
    assert.equal(checkPushThreatModel(make({ model: template, withManifest: false })).code, "template-unchanged", "the check also names it when no push approval is active");
    const critical = checkPushThreatModel(make({ model: template, stakes: "critical" }));
    assert.equal(critical.ok, false);
    assert.equal(critical.code, "PUSH-THREAT-MODEL-TEMPLATE-UNCHANGED");
    assert.match(critical.message, /template-unchanged/u);
    assert.doesNotMatch(critical.remedy, /materialize-push-threat-model/u, "materialize refuses while the file exists");
    const written = checkPushThreatModel(make({ model: "# Threat model of this project\n\nWhat a signature binds here.\n", stakes: "critical" }));
    assert.deepEqual({ ok: written.ok, code: written.code }, { ok: true, code: undefined }, "a project-specific model passes in every profile");

    const root = make({ model: template, stakes: "standard" });
    const prepared = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: root }), { foldPendingApprovalWrite: false });
    assert.equal(prepared.report.ready, true);
    assert.deepEqual(prepared.report.notices.map((entry) => [entry.id, entry.code]), [["push-threat-model", "template-unchanged"]]);
    const refused = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: make({ model: template, stakes: "critical" }) }), { foldPendingApprovalWrite: false });
    assert.equal(refused.report.ready, false);
    assert.equal(refused.report.checks.find((entry) => entry.id === "push-threat-model").code, "PUSH-THREAT-MODEL-TEMPLATE-UNCHANGED");
  } finally { for (const root of roots) rmSync(root, { recursive: true, force: true }); }
});

// C72 W3-CL2 (C28 rest; ADR-0122; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the close's Verify is reused when HEAD's tree is the verified candidate's tree,
// and the repository-mode promotion prints the exact commit command with its stage-0 trailers (push-prepare never commits it).
test("W3-CL2 C28: a Verify record bound to another commit but to HEAD's own tree is reused, with its provenance named; a different tree is still stale", () => {
  const root = mkdtempSync(join(tmpdir(), "w3cl2-reuse-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"]]) assert.equal(git(...args).status, 0);
    writeFileSync(join(root, "a.txt"), "a\n"); git("add", "-A"); assert.equal(git("commit", "-q", "-m", "one").status, 0);
    const head = git("rev-parse", "HEAD").stdout.trim(); const tree = git("rev-parse", "HEAD^{tree}").stdout.trim();
    const earlier = "2b757618133eb27b62f1e427b2fb55895da42d86";
    const base = readyDeps({ dir: root, gitHead: () => head });
    const withEvidence = (extra) => ({ ...base, readFile: (path) => (path.endsWith("verify-latest.json") ? JSON.stringify({ ...pushVerifyEvidence(earlier), ...extra }) : base.readFile(path)) });
    const verifyCheck = (deps) => pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps, { foldPendingApprovalWrite: false }).report.checks.find((entry) => entry.id === "verify-evidence");
    const reused = verifyCheck(withEvidence({ tree }));
    assert.equal(reused.ok, true, JSON.stringify(reused));
    assert.equal(reused.provenance?.verifiedTree, tree, "the reuse names the tree both sides share");
    const stale = verifyCheck(withEvidence({ tree: "0".repeat(40) }));
    assert.equal(stale.ok, false, "another tree is not reused");
    assert.equal(verifyCheck(withEvidence({ tree, exitCode: 1 })).ok, false, "a red record is never reused");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("W3-CL2 C28: the repository-mode promotion prints the exact stage and commit commands with the stage-0 trailers, names the paths, and does not commit anything itself", () => {
  const root = mkdtempSync(join(tmpdir(), "w3cl2-promote-"));
  try {
    for (const args of [["init", "-q", "-b", "main"], ["remote", "add", "origin", "https://example.invalid/project.git"]]) assert.equal(spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }).status, 0);
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: "p", repositoryMode: "local-only" }, null, 2)}\n`);
    const report = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps({ dir: root }), { foldPendingApprovalWrite: false }).report;
    const [notice] = report.notices;
    assert.deepEqual(notice.commit?.paths, ["project/pipeline.json"]);
    assert.equal(notice.commit?.steps?.length, 2);
    assert.equal(notice.commit.steps[0], "git add -- project/pipeline.json");
    assert.match(notice.commit.steps[1], /^git commit -m "[^"]+" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 \(elephant\)" -- project\/pipeline\.json$/u);
    assert.equal(spawnSync("git", ["-C", root, "log", "--oneline"], { encoding: "utf8" }).status !== 0, true, "push-prepare committed nothing (the repository still has no commit)");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72b C1 (C28 rest; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): what is missing before the signature is ONE ordered chain the agent can run itself;
// the human's only step is the signature. The close's full Verify is reused when only documentation changed since it.
const C1_ARGV = ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"];
function c1Fixture({ model, mode = "local-only", remote = true, modelText = null, reconciliation = false }) {
  const root = mkdtempSync(join(tmpdir(), "c72b-c1-"));
  const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  if (remote) assert.equal(git("remote", "add", "origin", "https://example.invalid/project.git").status, 0);
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: "p", repositoryMode: mode }, null, 2)}\n`);
  if (model) writeFileSync(join(root, "project", "push-threat-model.md"), modelText ?? "# Threat model of this project\n\nWhat a signature binds here.\n");
  if (reconciliation) { mkdirSync(join(root, "harness", "scripts"), { recursive: true }); writeFileSync(join(root, "harness", "scripts", "check-doc-reconciliation.mjs"), "// fixture\n"); }
  const deps = (extra = {}) => readyDeps({ dir: root, exists: (path) => path.endsWith("trust-policy.json") || (model && path.endsWith("push-threat-model.md")), ...extra });
  return { root, deps, prepare: (extra) => pushPrepareReport(C1_ARGV, deps(extra), { foldPendingApprovalWrite: false }) };
}
const chainIds = (report) => report.chain.steps.map((step) => step.id);
const FULL_CHAIN = ["repository-mode-promote", "repository-mode-stage", "repository-mode-commit", "push-threat-model-answers", "push-threat-model-materialize", "push-threat-model-stage",
  "push-threat-model-message", "push-threat-model-commit", "verify-again", "push-init", "sign-and-wait", "approve-push", "git-push"];

test("C72b-C1 C28: a missing promotion and threat model are printed as one ordered chain; every step is the agent's except the signature", () => {
  const { root, prepare } = c1Fixture({ model: false });
  try {
    const { report } = prepare();
    assert.equal(report.ready, false);
    assert.deepEqual(chainIds(report), FULL_CHAIN);
    assert.deepEqual(report.chain.steps.map((step) => step.n), FULL_CHAIN.map((_, index) => index + 1));
    assert.deepEqual(report.chain.steps.filter((step) => step.who === "human").map((step) => step.id), ["sign-and-wait"], "the signature is the one human step");
    const byId = Object.fromEntries(report.chain.steps.map((step) => [step.id, step]));
    assert.match(byId["repository-mode-promote"].command, /repository-mode-promote\.mjs.* --root .* --to remote-tracked/u);
    assert.equal(byId["repository-mode-stage"].command, "git add -- project/pipeline.json");
    assert.match(byId["repository-mode-commit"].command, /^git commit -m "[^"]+" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 \(elephant\)" -- project\/pipeline\.json$/u);
    assert.match(byId["push-threat-model-answers"].text, /scratch\/push-threat-answers\.json/u);
    assert.match(byId["push-threat-model-answers"].text, /JSON array of four/u);
    assert.match(byId["push-threat-model-materialize"].command, /pipeline-state\.mjs materialize-push-threat-model --answers-file scratch\/push-threat-answers\.json$/u);
    assert.equal(byId["push-threat-model-stage"].command, "git add -- project/push-threat-model.md");
    assert.match(byId["push-threat-model-commit"].command, /^git commit -F scratch\/.+ -- project\/push-threat-model\.md$/u);
    assert.match(byId["push-init"].command, /push-init\.mjs --root .* --by tester --remote origin --destination refs\/heads\/main$/u);
    assert.equal(byId["sign-and-wait"].command, null, "the subject binds the commits above, so the exact pair is printed by push-init after them");
    assert.equal(byId["sign-and-wait"].printedBy, "push-init");
    assert.match(byId["approve-push"].command, /pipeline-state\.mjs approve-push --by tester --remote origin --destination refs\/heads\/main --proof-request .* --proof-authority .* --proof /u);
    assert.match(byId["git-push"].command, /^git push origin HEAD:refs\/heads\/main$/u);
    assert.equal(report.chain.steps.every((step) => step.who === "human" || typeof step.text === "string" && step.text !== ""), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C72b-C1 C28: only what is missing is in the chain; a ready report without a notice carries none; chat has no signature step", () => {
  const modelOnly = c1Fixture({ model: false, mode: "remote-tracked" });
  const modeOnly = c1Fixture({ model: true });
  const nothing = c1Fixture({ model: true, mode: "remote-tracked" });
  try {
    const noModel = modelOnly.prepare().report;
    assert.deepEqual(chainIds(noModel), ["push-threat-model-answers", "push-threat-model-materialize", "push-threat-model-stage", "push-threat-model-message", "push-threat-model-commit", "push-init", "sign-and-wait", "approve-push", "git-push"],
      "the threat model is an evidence path, so no Verify step is added for it");
    const mode = modeOnly.prepare().report;
    assert.equal(mode.ready, true, "the promotion is advice: ready does not move");
    assert.deepEqual(chainIds(mode), ["repository-mode-promote", "repository-mode-stage", "repository-mode-commit", "verify-again", "push-init", "sign-and-wait", "approve-push", "git-push"]);
    assert.equal(Object.hasOwn(nothing.prepare().report, "chain"), false, "nothing missing, nothing to chain");
    const chat = c1Fixture({ model: true });
    try {
      const chatReport = chat.prepare({ readHumanApprovalMode: () => ({ mode: "chat", scope: "global" }) }).report;
      assert.deepEqual(chainIds(chatReport), ["repository-mode-promote", "repository-mode-stage", "repository-mode-commit", "verify-again", "push-init", "approve-push", "git-push"]);
      assert.doesNotMatch(chatReport.chain.steps.find((step) => step.id === "approve-push").command, /--proof/u);
    } finally { rmSync(chat.root, { recursive: true, force: true }); }
  } finally { for (const fixture of [modelOnly, modeOnly, nothing]) rmSync(fixture.root, { recursive: true, force: true }); }
});

test("C72b-C1 C28: the chain names only commands that will not refuse: the writer steps only for an absent model or the generated unanswered block, the push-init range when the project has reconciliation", async () => {
  const template = readFileSync(join(REPO_ROOT, "plugins", "pipeline-core", "docs", "default-push-threat-model.md"), "utf8");
  const { PUSH_THREAT_MODEL_UNCHANGED_MARKER } = await import("../lib/push-threat-model-materialize.mjs");
  const raw = c1Fixture({ model: true, modelText: template });
  const generated = c1Fixture({ model: true, mode: "remote-tracked", modelText: `${template}\n## Project judgement\n\n${PUSH_THREAT_MODEL_UNCHANGED_MARKER}\n` });
  const rawOnly = c1Fixture({ model: true, mode: "remote-tracked", modelText: template });
  const ranged = c1Fixture({ model: false, reconciliation: true });
  try {
    assert.deepEqual(chainIds(raw.prepare().report), ["repository-mode-promote", "repository-mode-stage", "repository-mode-commit", "verify-again", "push-init", "sign-and-wait", "approve-push", "git-push"],
      "the raw shipped template is not completable by the writer, so no writer step is printed for it");
    assert.deepEqual(chainIds(generated.prepare().report).slice(0, 5), ["push-threat-model-answers", "push-threat-model-materialize", "push-threat-model-stage", "push-threat-model-message", "push-threat-model-commit"], "the generated unanswered block is completed by the writer");
    assert.equal(Object.hasOwn(rawOnly.prepare().report, "chain"), false, "an uncompletable template alone leaves the check's own notice and remedy");
    const initStep = (report) => report.chain.steps.find((step) => step.id === "push-init");
    assert.match(initStep(ranged.prepare().report).text, /--base <ref> --candidate <ref>/u);
    assert.doesNotMatch(initStep(c1Fixture({ model: false }).prepare().report).text, /--base/u);
  } finally { for (const fixture of [raw, generated, rawOnly, ranged]) rmSync(fixture.root, { recursive: true, force: true }); }
});

test("C72b-C1 C28: printReport writes the chain to stderr in order even when the report is not ready; stdout stays the machine-readable report", () => {
  const { root, prepare } = c1Fixture({ model: false });
  try {
    const result = prepare();
    assert.equal(result.lines, null);
    let stdout = ""; let stderr = "";
    printReport(result, { write: (text) => { stdout += text; }, writeError: (text) => { stderr += text; } });
    assert.equal(JSON.parse(stdout).chain.steps.length, FULL_CHAIN.length);
    const positions = ["repository-mode-promote.mjs", "git add -- project/pipeline.json", "materialize-push-threat-model --answers-file", "git add -- project/push-threat-model.md", "push-init.mjs", "approve-push", "git push origin HEAD:refs/heads/main"].map((needle) => stderr.indexOf(needle));
    assert.equal(positions.every((at) => at >= 0), true, stderr);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, "printed in chain order");
    assert.match(stderr, /^1\. \[agent\]/mu);
    assert.match(stderr, /\[human\] Signature: /u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C72b-C1 C28: the chain also leads a ready report and the signing pair stays last", () => {
  const { root, prepare } = c1Fixture({ model: true });
  try {
    const result = prepare();
    let stderr = "";
    printReport(result, { write: () => {}, writeError: (text) => { stderr += text; } });
    assert.ok(stderr.indexOf("repository-mode-promote.mjs") >= 0 && stderr.indexOf("repository-mode-promote.mjs") < stderr.indexOf("Step: human authorize-critical"), "the chain comes before the signing block");
    assert.ok(stderr.indexOf(result.lines.signAndWait) > stderr.indexOf("Step: agent push"), "the signing block is still last");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C72b-C1 C28: the documentation path classes are exactly docs/**/*.md, README.md and CHANGELOG.md at the root", async () => {
  const core = await import("../lib/push-prepare-core.mjs");
  assert.equal(typeof core.isDocsOnlyPath, "function", "the shared classifier is exported from the lib");
  for (const path of ["docs/guide.md", "docs/a/b/c.md", "README.md", "CHANGELOG.md"]) assert.equal(core.isDocsOnlyPath(path), true, path);
  for (const path of ["docs/img/x.png", "docs/script.mjs", "docs", "docs/", "CLAUDE.md", "AGENTS.md", "src/README.md", "project/pipeline.json", "specs/f/spec.md", "specs/f/prd.md", "docs/../src/a.md", "/docs/a.md", "docs//a.md", "x/docs/a.md", ""]) assert.equal(core.isDocsOnlyPath(path), false, path);
});

test("C72b-C1 C28: the close's Verify is reused when only documentation changed since it, with the commits and paths named; anything else is stale", () => {
  const root = mkdtempSync(join(tmpdir(), "c72b-c1-docs-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"]]) assert.equal(git(...args).status, 0);
    const commit = (files, message) => {
      for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
      assert.equal(git("add", "-A").status, 0); assert.equal(git("commit", "-q", "-m", message).status, 0);
      return git("rev-parse", "HEAD").stdout.trim();
    };
    const verified = commit({ "src/a.mjs": "export const a = 1;\n", "docs/guide.md": "one\n", "README.md": "r\n", "CLAUDE.md": "c\n", "project/pipeline.json": "{}\n" }, "verified");
    const check = (head, record = pushVerifyEvidence(verified)) => {
      const base = readyDeps({ dir: root, gitHead: () => head });
      const deps = { ...base, readFile: (path) => (path.endsWith("verify-latest.json") ? JSON.stringify(record) : base.readFile(path)) };
      return pushPrepareReport(C1_ARGV, deps, { foldPendingApprovalWrite: false }).report.checks.find((entry) => entry.id === "verify-evidence");
    };
    const docs = commit({ "docs/guide.md": "two\n", "docs/new/more.md": "m\n", "README.md": "r2\n" }, "docs only");
    const reused = check(docs);
    assert.equal(reused.ok, true, JSON.stringify(reused));
    assert.match(reused.message, /docs-only carry-forward/u);
    assert.equal(Object.hasOwn(reused, "caveat"), false, "R5: the shared reader names the documentation class, so no caveat that the guards may refuse it");
    assert.deepEqual(reused.provenance?.changedPaths, ["README.md", "docs/guide.md", "docs/new/more.md"]);
    assert.equal(reused.provenance?.verifiedCommit, verified);
    assert.equal(check(docs, { ...pushVerifyEvidence(verified), exitCode: 1 }).ok, false, "a red record is never reused");
    assert.equal(check(docs, pushVerifyEvidence("2b757618133eb27b62f1e427b2fb55895da42d86")).ok, false, "a record that is not an ancestor of HEAD is not reused");
    const mixed = commit({ "docs/guide.md": "three\n", "src/a.mjs": "export const a = 2;\n" }, "docs and code");
    assert.equal(check(mixed).ok, false, "one product path ends the reuse, whatever else changed");
    const rename = commit({ "docs/moved.md": "x\n" }, "docs again");
    assert.equal(git("mv", "docs/moved.md", "src/moved.md").status, 0); assert.equal(git("commit", "-q", "-m", "move out of docs").status, 0);
    assert.equal(check(git("rev-parse", "HEAD").stdout.trim()).ok, false, "a file moved out of docs/ is a product path");
    for (const [path, text] of [["CLAUDE.md", "c2\n"], ["project/pipeline.json", "{ }\n"], ["docs/diagram.png", "png\n"]]) {
      const base = git("rev-parse", "HEAD").stdout.trim();
      const head = commit({ [path]: text }, `touch ${path}`);
      assert.equal(check(head, pushVerifyEvidence(base)).ok, false, `${path} is not a documentation path`);
    }
    assert.ok(rename);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C72b-R5 AC-264: push preparation asks the shared carry-forward reader, so a declared product set and a calibration change are not reused as documentation", () => {
  const root = mkdtempSync(join(tmpdir(), "c72b-r5-docs-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    for (const args of [["init", "-q", "-b", "main"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"]]) assert.equal(git(...args).status, 0);
    const commit = (files, message) => {
      for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
      assert.equal(git("add", "-A").status, 0); assert.equal(git("commit", "-q", "-m", message).status, 0);
      return git("rev-parse", "HEAD").stdout.trim();
    };
    const check = (verified, head) => {
      const base = readyDeps({ dir: root, gitHead: () => head });
      const deps = { ...base, readFile: (path) => (path.endsWith("verify-latest.json") ? JSON.stringify(pushVerifyEvidence(verified)) : base.readFile(path)) };
      return pushPrepareReport(C1_ARGV, deps, { foldPendingApprovalWrite: false }).report.checks.find((entry) => entry.id === "verify-evidence");
    };
    // A project that declares productPaths naming docs/: a docs follower changes the product set, so the shared reader refuses it.
    const declared = commit({ "src/a.mjs": "export const a = 1;\n", "docs/guide.md": "one\n", "README.md": "r\n", "project/pipeline.json": JSON.stringify({ productPaths: ["docs/"] }) + "\n" }, "declared");
    const declaredDocs = commit({ "docs/guide.md": "two\n" }, "docs follower");
    const refused = check(declared, declaredDocs);
    assert.equal(refused.ok, false, JSON.stringify(refused));
    // A calibration change inside the range, reverted in the follower: the final diff is documentation only, the reader still refuses.
    const calibrated = commit({ "project/pipeline.json": JSON.stringify({ productPaths: ["src/"] }) + "\n" }, "declare src");
    commit({ "project/pipeline.json": "{}\n" }, "change calibration");
    const reverted = commit({ "project/pipeline.json": JSON.stringify({ productPaths: ["src/"] }) + "\n", "docs/guide.md": "three\n" }, "revert calibration with docs");
    const changed = check(calibrated, reverted);
    assert.equal(changed.ok, false, JSON.stringify(changed));
    // The plain documentation-only follower of a project without a declared set stays reusable, and its report carries no stale caveat.
    const plain = commit({ "project/pipeline.json": "{}\n" }, "undeclare");
    const plainDocs = commit({ "README.md": "r2\n" }, "plain docs follower");
    const reused = check(plain, plainDocs);
    assert.equal(reused.ok, true, JSON.stringify(reused));
    assert.match(reused.message, /docs-only carry-forward/u);
    assert.equal(Object.hasOwn(reused, "caveat"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C76 P-2: read-only notice naming active gh account (if available) and parsed GitHub remote owner before the push signature.
test("C76 P-2: push-prepare emits read-only gh account and remote owner notice before push signature and never blocks if gh is absent", async () => {
  const core = await import("../lib/push-prepare-core.mjs");
  assert.equal(typeof core.parseGitHubRemoteOwner, "function");
  assert.equal(core.parseGitHubRemoteOwner("https://github.com/octo-owner/repo.git"), "octo-owner");
  assert.equal(core.parseGitHubRemoteOwner("git@github.com:octo-owner/repo.git"), "octo-owner");
  assert.equal(core.parseGitHubRemoteOwner("ssh://git@github.com/octo-owner/repo"), "octo-owner");
  assert.equal(core.parseGitHubRemoteOwner("https://example.invalid/owner/repo.git"), null);

  const { root, prepare } = c1Fixture({ model: true, mode: "remote-tracked" });
  try {
    const withRemote = (extra) => prepare({
      spawn: (cmd, args) => {
        if (cmd === "git" && args.includes("get-url")) return { status: 0, stdout: "git@github.com:octo-owner/my-repo.git\n", stderr: "" };
        if (cmd === "git" && args.includes("remote")) return { status: 0, stdout: "origin\n", stderr: "" };
        return { status: 1, stdout: "", stderr: "" };
      },
      ...extra,
    });
    const ok = withRemote({
      ghSpawn: () => ({ status: 0, stdout: "github.com\n  ✓ Logged in to github.com account octo-user (keyring)\n  - Active account: true\n", stderr: "" }),
    });
    assert.equal(ok.report.ready, true);
    const notice = ok.report.notices?.find((entry) => entry.id === "gh-account");
    assert.ok(notice, `expected gh-account notice in ${JSON.stringify(ok.report.notices)}`);
    assert.match(notice.message, /octo-user/u);
    assert.match(notice.message, /octo-owner/u);
    const sigIdx = ok.lines.authorize.indexOf("Human signature: authorizes only this prepared remote push.");
    assert.ok(sigIdx > 0, `expected notice before signature: ${JSON.stringify(ok.lines.authorize)}`);
    const noticeBlock = ok.lines.authorize.slice(0, sigIdx).join(" ");
    assert.ok(noticeBlock.includes("octo-user") && noticeBlock.includes("octo-owner"), `expected notice before signature: ${JSON.stringify(ok.lines.authorize)}`);
    assert.equal(ok.lines.authorize.every((line) => line.length <= 72), true, JSON.stringify(ok.lines.authorize));

    const missingGh = withRemote({
      ghSpawn: () => ({ error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }), status: null, stdout: "", stderr: "" }),
    });
    assert.equal(missingGh.report.ready, true, "missing gh never blocks push-prepare");
    const offlineNotice = missingGh.report.notices?.find((entry) => entry.id === "gh-account");
    assert.ok(offlineNotice, "owner notice still emitted when gh is absent");
    assert.match(offlineNotice.message, /octo-owner/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C80-W4-4B D4: pushPrepareReport auto-discards consumed untracked project/resume-hint.json before clean-tree check while preserving unconsumed or tracked ones", () => {
  const makeGitRoot = () => {
    const root = mkdtempSync(join(tmpdir(), "pp-d4-"));
    const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: "p", repositoryMode: "remote-tracked" }, null, 2)}\n`);
    writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat model\n");
    git("add", ".");
    git("commit", "-q", "-m", "init");
    return { root, git };
  };

  // 1. Consumed untracked resume-hint.json is auto-discarded -> working-tree-clean passes
  const consumed = makeGitRoot();
  try {
    writeFileSync(join(consumed.root, "project", "resume-hint.json"), JSON.stringify({ intent: "x" }));
    const res = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: consumed.root, gitStatus: undefined, anyConsumptionReceiptFn: () => ({ outcome: "found" }) }),
      { foldPendingApprovalWrite: false });
    assert.equal(existsSync(join(consumed.root, "project", "resume-hint.json")), false, "consumed untracked hint is auto-removed");
    assert.equal(res.report.checks.find((c) => c.id === "working-tree-clean")?.ok, true);
  } finally { rmSync(consumed.root, { recursive: true, force: true }); }

  // 2. Unconsumed untracked resume-hint.json is preserved -> working-tree-clean fails
  const unconsumed = makeGitRoot();
  try {
    writeFileSync(join(unconsumed.root, "project", "resume-hint.json"), JSON.stringify({ intent: "x" }));
    const res = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: unconsumed.root, gitStatus: undefined, anyConsumptionReceiptFn: () => ({ outcome: "absent" }) }),
      { foldPendingApprovalWrite: false });
    assert.equal(existsSync(join(unconsumed.root, "project", "resume-hint.json")), true, "unconsumed untracked hint is preserved");
    assert.equal(res.report.checks.find((c) => c.id === "working-tree-clean")?.ok, false);
  } finally { rmSync(unconsumed.root, { recursive: true, force: true }); }

  // 3. Tracked consumed resume-hint.json is never auto-removed
  const tracked = makeGitRoot();
  try {
    writeFileSync(join(tracked.root, "project", "resume-hint.json"), JSON.stringify({ intent: "x" }));
    tracked.git("add", "project/resume-hint.json");
    tracked.git("commit", "-q", "-m", "track hint");
    writeFileSync(join(tracked.root, "project", "resume-hint.json"), JSON.stringify({ intent: "y" }));
    const res = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: tracked.root, gitStatus: undefined, anyConsumptionReceiptFn: () => ({ outcome: "found" }) }),
      { foldPendingApprovalWrite: false });
    assert.equal(existsSync(join(tracked.root, "project", "resume-hint.json")), true, "tracked hint is never auto-removed");
    assert.equal(res.report.checks.find((c) => c.id === "working-tree-clean")?.ok, false);
  } finally { rmSync(tracked.root, { recursive: true, force: true }); }
});

test("C81-9: PUSH-GH-ACCOUNT-NOTICE includes gh auth switch poCommand and hint on mismatch and omits poCommand on match or unavailable gh", () => {
  const { root, prepare } = c1Fixture({ model: true, mode: "remote-tracked" });
  try {
    const withRemote = (extra) => prepare({
      spawn: (cmd, args) => {
        if (cmd === "git" && args.includes("get-url")) return { status: 0, stdout: "git@github.com:octo-owner/my-repo.git\n", stderr: "" };
        if (cmd === "git" && args.includes("remote")) return { status: 0, stdout: "origin\n", stderr: "" };
        return { status: 1, stdout: "", stderr: "" };
      },
      ...extra,
    });

    const mismatch = withRemote({
      ghSpawn: () => ({ status: 0, stdout: "github.com\n  ✓ Logged in to github.com account octo-user (keyring)\n  - Active account: true\n", stderr: "" }),
    });
    const mismatchNotice = mismatch.report.notices?.find((entry) => entry.code === "PUSH-GH-ACCOUNT-NOTICE");
    assert.ok(mismatchNotice, "expected PUSH-GH-ACCOUNT-NOTICE on mismatch");
    assert.equal(mismatchNotice.poCommand, "gh auth switch --user octo-owner");
    assert.ok(mismatchNotice.message.includes("; switch in your terminal before pushing: gh auth switch --user octo-owner"));
    assert.ok(mismatch.lines.authorize.some((line) => line.includes("gh auth switch --user octo-owner")));

    const match = withRemote({
      ghSpawn: () => ({ status: 0, stdout: "github.com\n  ✓ Logged in to github.com account octo-owner (keyring)\n  - Active account: true\n", stderr: "" }),
    });
    const matchNotice = match.report.notices?.find((entry) => entry.code === "PUSH-GH-ACCOUNT-NOTICE");
    assert.ok(matchNotice, "expected PUSH-GH-ACCOUNT-NOTICE on match");
    assert.equal(Object.hasOwn(matchNotice, "poCommand"), false);
    assert.doesNotMatch(matchNotice.message, /gh auth switch/u);

    const unavailable = withRemote({
      ghSpawn: () => ({ error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }), status: null, stdout: "", stderr: "" }),
    });
    const unavailableNotice = unavailable.report.notices?.find((entry) => entry.code === "PUSH-GH-ACCOUNT-NOTICE");
    assert.ok(unavailableNotice, "expected PUSH-GH-ACCOUNT-NOTICE when gh is unavailable");
    assert.equal(Object.hasOwn(unavailableNotice, "poCommand"), false);
    assert.doesNotMatch(unavailableNotice.message, /gh auth switch/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C81-W7-2A: non-slim push-prepare emits report.afterPush.followUp for non-consumer repos and printReport prints audit-proof-followup.mjs in stderr", () => {
  const nonConsumerDir = mkdtempSync(join(SCRATCH, "push-prepare-nonconsumer-"));
  try {
    mkdirSync(join(nonConsumerDir, "plugins", "pipeline-core"), { recursive: true });
    writeFileSync(join(nonConsumerDir, "plugins", "pipeline-core", "plugin.json"), JSON.stringify({ name: "pipeline-core" }));
    const deps = readyDeps({ dir: nonConsumerDir, loadManifestSafe: blockingSecurity });

    // 1. Signature mode (non-slim): followUp in report and afterPushFollowUp in lines + stderr after gitPush
    const sig = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
    assert.equal(sig.ok, true);
    assert.equal(sig.report.ready, true);
    assert.ok(sig.report.afterPush?.followUp?.command?.some((part) => part.includes("audit-proof-followup.mjs")),
      `expected afterPush.followUp in non-consumer signature report: ${JSON.stringify(sig.report.afterPush)}`);
    assert.equal(typeof sig.lines.afterPushFollowUp, "string");
    assert.match(sig.lines.afterPushFollowUp, /audit-proof-followup\.mjs/u);
    let sigStderr = "";
    printReport(sig, { write: () => {}, writeError: (text) => { sigStderr += text; } });
    assert.match(sigStderr, /audit-proof-followup\.mjs/u);
    assert.ok(sigStderr.indexOf("audit-proof-followup.mjs") > sigStderr.indexOf("Step: agent push"), "afterPushFollowUp prints after gitPush");
    assert.equal(sigStderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, sigStderr);

    // 2. Chat mode (non-slim): followUp in report and afterPushFollowUp in lines + stderr
    const chat = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: nonConsumerDir, readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "gates.human_approval", scope: "global" }) }),
    );
    assert.equal(chat.ok, true);
    assert.equal(chat.report.ready, true);
    assert.ok(chat.report.afterPush?.followUp?.command?.some((part) => part.includes("audit-proof-followup.mjs")));
    assert.equal(typeof chat.lines.afterPushFollowUp, "string");
    let chatStderr = "";
    printReport(chat, { write: () => {}, writeError: (text) => { chatStderr += text; } });
    assert.match(chatStderr, /audit-proof-followup\.mjs/u);
    assert.equal(chatStderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, chatStderr);

    // 3. Slim --checkpoint profile: no followUp emitted or printed
    const slim = pushPrepareReport(CHECKPOINT_ARGV, deps, slimOptions);
    assert.equal(slim.ok, true);
    assert.equal(slim.report.ready, true);
    assert.equal(slim.report.afterPush?.followUp, undefined);
    assert.equal(slim.lines.afterPushFollowUp, undefined);
    let slimStderr = "";
    printReport(slim, { write: () => {}, writeError: (text) => { slimStderr += text; } });
    assert.doesNotMatch(slimStderr, /audit-proof-followup\.mjs/u);
  } finally {
    rmSync(nonConsumerDir, { recursive: true, force: true });
  }
});

test("C81B-W1: sealed mini low-risk close passes critic-bound-verify when commit and tree match, and fails on mismatch", () => {
  const miniDir = mkdtempSync(join(SCRATCH, "push-prepare-mini-close-"));
  const HEAD_TREE = "2b8672994a1f62165d678f692710012a1f4a3c19";
  try {
    const closeDir = join(miniDir, ".git", "agent-pipeline", "publication-close", "lc-mini-1");
    mkdirSync(join(closeDir, "evidence"), { recursive: true });
    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: HEAD,
      candidateTree: HEAD_TREE,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "skipped-mini-low-risk",
    }));
    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      candidateOid: HEAD,
      candidateTree: HEAD_TREE,
      phase: "closed-local",
    }));
    const runWithTree = (tree) => pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({
        dir: miniDir,
        gitCommonDir: () => join(miniDir, ".git"),
        spawn: (_cmd, args) => args.includes("HEAD^{tree}") ? { status: 0, stdout: `${tree}\n` } : { status: 1, stdout: "" },
        requiresPublicationReview: () => true,
        checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }),
      }),
    );

    const matched = runWithTree(HEAD_TREE);
    const matchedCheck = matched.report.checks.find((check) => check.id === "critic-bound-verify");
    assert.equal(matchedCheck?.ok, true, JSON.stringify(matchedCheck));
    assert.match(matchedCheck?.message ?? "", /skipped-mini-low-risk/u);
    assert.equal(matched.report.ready, true);

    const mismatchedTree = runWithTree("9".repeat(40));
    const mismatchedCheck = mismatchedTree.report.checks.find((check) => check.id === "critic-bound-verify");
    assert.equal(mismatchedCheck?.ok, false, JSON.stringify(mismatchedCheck));
    assert.equal(mismatchedTree.report.ready, false);

    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      candidateOid: "8".repeat(40),
      candidateTree: HEAD_TREE,
      phase: "closed-local",
    }));
    const mismatchedCommit = runWithTree(HEAD_TREE);
    assert.equal(mismatchedCommit.report.checks.find((check) => check.id === "critic-bound-verify")?.ok, false);
  } finally {
    rmSync(miniDir, { recursive: true, force: true });
  }
});

test("C84-W5: hasSealedMiniLowRiskClose carries sealed mini close across post-close push-setup commits and blocks on product/test/architecture edits", () => {
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-c84w5-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: repoDir, env: cleanEnv, encoding: "utf8" });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return res.stdout.trim();
  };
  const put = (rel, content) => {
    mkdirSync(dirname(join(repoDir, rel)), { recursive: true });
    writeFileSync(join(repoDir, rel), content);
  };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    put("src/app.mjs", "export const ok = true;\n");
    put("project/pipeline.yaml", "mode: local-only\n");
    git("add", ".");
    git("commit", "-qm", "feat: close mini feature");
    const closeCommit = git("rev-parse", "HEAD");
    const closeTree = git("rev-parse", "HEAD^{tree}");

    const commonDir = join(repoDir, ".git");
    const closeDir = join(commonDir, "agent-pipeline", "publication-close", "lc-mini-c84w5");
    mkdirSync(join(closeDir, "evidence"), { recursive: true });
    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "skipped-mini-low-risk",
    }));
    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      candidateOid: closeCommit,
      candidateTree: closeTree,
      phase: "closed-local",
    }));

    // Advance HEAD by 2 commits touching ONLY post-close push-setup files
    put("project/pipeline.yaml", "mode: remote-tracked\n");
    git("add", "project/pipeline.yaml");
    git("commit", "-qm", "chore: promote repository to remote-tracked");

    put("project/push-threat-model.md", "# Push Threat Model\n\nScoped entry.\n");
    git("add", "project/push-threat-model.md");
    git("commit", "-qm", "docs: commit push-threat-model");

    const headCommit = git("rev-parse", "HEAD");
    const headTree = git("rev-parse", "HEAD^{tree}");

    // (a) Direct + pushPrepareReport pass when HEAD is 2 commits ahead touching only push-setup files
    assert.equal(hasSealedMiniLowRiskClose({ commonDir, headCommit, headTree, repoDir }), true);
    const prepared = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({
        dir: repoDir,
        gitHead: () => headCommit,
        gitCommonDir: () => commonDir,
        readFile: (path) => {
          if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence(headCommit));
          return readyDeps().readFile(path);
        },
        requiresPublicationReview: () => true,
        checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }),
      }),
    );
    const carryCheck = prepared.report.checks.find((check) => check.id === "critic-bound-verify");
    assert.equal(carryCheck?.ok, true, JSON.stringify(carryCheck));
    assert.match(carryCheck?.message ?? "", /skipped-mini-low-risk/u);
    assert.equal(prepared.report.ready, true);

    // (b) Any post-close commit touching product, test, or architecture files must return false
    for (const [rel, content] of [
      ["src/app.mjs", "export const ok = false;\n"],
      ["src/app.test.mjs", "import assert from 'node:assert/strict'; assert.ok(true);\n"],
      ["architecture/boundary-policy.json", "{}\n"],
    ]) {
      git("checkout", "-q", headCommit);
      put(rel, content);
      git("add", rel);
      git("commit", "-qm", `chore: touch ${rel}`);
      const badCommit = git("rev-parse", "HEAD");
      const badTree = git("rev-parse", "HEAD^{tree}");
      assert.equal(
        hasSealedMiniLowRiskClose({ commonDir, headCommit: badCommit, headTree: badTree, repoDir }),
        false,
        `expected false when post-close commit touches ${rel}`,
      );
    }
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C85-W2: push-prepare notices and authorize-critical --kind push surface agent-proposed risk acceptances verbatim", async () => {
  const support = await import("./push-prepare-cli-support.mjs");
  const { runHumanApproval } = await import("./po-human-approval.mjs");
  assert.equal(typeof support.threatModelRiskAcceptanceNotice, "function");

  const root = mkdtempSync(join(SCRATCH, "push-prepare-c85w2-"));
  const extDir = mkdtempSync(join(SCRATCH, "push-prepare-c85w2-ext-"));
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "specs", "c85-w2"), { recursive: true });
    writeFileSync(join(root, "specs", "c85-w2", "plan.md"), "# Plan\n");
    writeFileSync(join(root, "specs", "c85-w2", "spec.md"), "# Spec\n");
    writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "demo", repositoryMode: "remote-tracked" }));
    writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat Model\n\n## Residual risks\n- None\n");

    assert.equal(support.threatModelRiskAcceptanceNotice(root), null);
    const cleanPrep = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: root }),
      { foldPendingApprovalWrite: false },
    );
    assert.equal(cleanPrep.report.notices?.some((n) => n.code === "PUSH-THREAT-MODEL-AGENT-RISK-ACCEPTANCES") ?? false, false);

    const riskText = "Branch protection disabled; accepted for a private mirror";
    writeFileSync(join(root, "project", "push-threat-model.md"), `# Threat Model\n\n## Residual risks\n- ${riskText}\n`);
    const notice = support.threatModelRiskAcceptanceNotice(root);
    assert.equal(notice?.id, "push-threat-model-risk-acceptances");
    assert.equal(notice?.code, "PUSH-THREAT-MODEL-AGENT-RISK-ACCEPTANCES");
    assert.deepEqual(notice?.agentProposedAcceptances, [riskText]);
    assert.ok(notice?.message?.includes("agent-proposed") || notice?.message?.includes(riskText));

    const prepWithRisk = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({ dir: root }),
      { foldPendingApprovalWrite: false },
    );
    const emitted = prepWithRisk.report.notices?.find((n) => n.code === "PUSH-THREAT-MODEL-AGENT-RISK-ACCEPTANCES");
    assert.ok(emitted, `expected PUSH-THREAT-MODEL-AGENT-RISK-ACCEPTANCES in ${JSON.stringify(prepWithRisk.report.notices)}`);
    assert.deepEqual(emitted.agentProposedAcceptances, [riskText]);

    // Verify authorize-critical --kind push prints verbatim agent-proposed risk acceptance before signing
    const pemBegin = ["-----BEGIN ", "ENCRYPTED PRIVATE KEY-----"].join("");
    const pemEnd = ["-----END ", "ENCRYPTED PRIVATE KEY-----"].join("");
    writeFileSync(join(extDir, "po-private.pem"), `${pemBegin}\nMII=\n${pemEnd}\n`);
    writeFileSync(join(extDir, "po-public.pem"), "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n");
    writeFileSync(join(extDir, "trust-policy.json"), JSON.stringify({ keyReference: "local-po-key", publicKeySha256: "a".repeat(64), humanName: "Test PO" }));
    const captureDisclosure = (language) => {
      let captured = "";
      const origWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk, ...rest) => { captured += String(chunk); return true; };
      try {
        assert.throws(() => runHumanApproval([
          "authorize-critical", "--repo-root", root, "--directory", extDir,
          "--feature-id", "c85-w2", "--plan", "specs/c85-w2/plan.md", "--spec", "specs/c85-w2/spec.md",
          "--kind", "push", "--subject-sha256", "b".repeat(64), "--expires-at", "2099-01-01T00:00:00.000Z",
        ], {
          isTTY: true,
          observeCandidate: () => ({ commit: "c".repeat(40), tree: "d".repeat(40) }),
          resolveHumanFacingLanguageFn: () => language,
          spawn: (cmd, args) => {
            if (cmd === "openssl" && Array.isArray(args) && args[0] === "pkeyutl") throw new Error("stop-at-sign");
            return { status: 0, stdout: "", stderr: "" };
          },
        }), /stop-at-sign/u);
      } finally {
        process.stdout.write = origWrite;
      }
      return captured;
    };
    const enOut = captureDisclosure("en");
    assert.ok(enOut.includes(`agent-proposed push risk acceptance (signing decides this): "${riskText}"`), enOut);
    const deOut = captureDisclosure("de");
    assert.ok(deOut.includes(`vom Agenten vorgeschlagene Push-Risikoakzeptanz (Ihre Signatur entscheidet): "${riskText}"`), deOut);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
});

test("C91-3a: rendered authorize-critical, approve-push, and buildPushChain commands carry process.execPath instead of bare node", async () => {
  const { buildPushChain } = await import("../lib/push-prepare-core.mjs");
  const unwrapPosixCmd = (text) => {
    const start = text.indexOf("POSIX:\n");
    const slice = start >= 0 ? text.slice(start + "POSIX:\n".length) : text;
    const end = slice.indexOf('\neval "$CMD"');
    const block = end >= 0 ? slice.slice(0, end) : slice;
    return block.replace(/^CMD=/u, "").replace(/'\nCMD=\$\{CMD\}'/gu, "").replace(/^'/u, "").replace(/'$/u, "");
  };
  const expectedExec = process.execPath.replaceAll("\\", "/");

  const sig = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps());
  assert.equal(sig.ok, true);
  assert.equal(sig.report.ready, true);
  const authCmd = unwrapPosixCmd(sig.lines.authorize.join("\n"));
  const approveCmd = unwrapPosixCmd(sig.lines.approvePush.join("\n"));
  assert.ok(authCmd.includes(expectedExec), `expected process.execPath (${expectedExec}) in authorize-critical: ${authCmd}`);
  assert.doesNotMatch(authCmd, /^'?node\b/u);
  assert.ok(approveCmd.includes(expectedExec), `expected process.execPath (${expectedExec}) in approve-push: ${approveCmd}`);
  assert.doesNotMatch(approveCmd, /^'?node\b/u);

  const chat = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({ readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "gates.human_approval", scope: "global" }) }),
  );
  assert.equal(chat.ok, true);
  const chatApproveCmd = unwrapPosixCmd(chat.lines.approvePush.join("\n"));
  assert.ok(chatApproveCmd.includes(expectedExec), `expected process.execPath (${expectedExec}) in chat approve-push: ${chatApproveCmd}`);
  assert.doesNotMatch(chatApproveCmd, /^'?node\b/u);

  const chain = buildPushChain({
    threatModel: true,
    threatModelPath: "project/push-threat-model.md",
    pipelineState: "/plugin/scripts/pipeline-state.mjs",
    pushInit: { argv: ["/plugin/scripts/push-init.mjs", "--root", "/repo"] },
    approvePush: { argv: ["/plugin/scripts/pipeline-state.mjs", "approve-push"] },
    gitPush: { executable: "git", argv: ["push", "origin", "HEAD:refs/heads/main"] },
  });
  const byId = Object.fromEntries(chain.steps.map((step) => [step.id, step]));
  for (const id of ["push-threat-model-materialize", "push-init", "approve-push"]) {
    assert.ok(byId[id].command.includes(process.execPath), `expected process.execPath in chain step ${id}: ${byId[id].command}`);
    assert.doesNotMatch(byId[id].command, /^node\s/u);
  }
});

test("C93-4B (P1-1): default signature expiry window uses DEFAULT_SIGNATURE_WINDOW_MS (3 hours)", async () => {
  const { DEFAULT_SIGNATURE_WINDOW_MS } = await import("../lib/signed-proof-wait.mjs");
  assert.equal(DEFAULT_SIGNATURE_WINDOW_MS, 3 * 3_600_000);
  let capturedExpiresAt = null;
  const before = Date.now();
  const result = pushPrepareReport(
    ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
    readyDeps({
      now: undefined,
      authorizeCriticalPushCommand: ({ repoRoot, featureId, plan, spec, subjectSha256, expiresAt }) => {
        capturedExpiresAt = expiresAt;
        return {
          executable: "node",
          argv: [
            "/plugin-root/scripts/po-human-approval.mjs", "authorize-critical",
            "--repo-root", repoRoot, "--feature-id", featureId,
            "--plan", plan, "--spec", spec, "--kind", "push",
            "--subject-sha256", subjectSha256, "--expires-at", expiresAt,
          ],
        };
      },
    }),
  );
  const after = Date.now();
  assert.equal(result.ok, true);
  assert.equal(result.report.ready, true);
  assert.equal(typeof capturedExpiresAt, "string");
  const expiresMs = Date.parse(capturedExpiresAt);
  assert.ok(Number.isFinite(expiresMs), `invalid expiresAt: ${capturedExpiresAt}`);
  assert.ok(expiresMs >= before + DEFAULT_SIGNATURE_WINDOW_MS - 1000, `expected >= 3h window, got ${expiresMs - before} ms`);
  assert.ok(expiresMs <= after + DEFAULT_SIGNATURE_WINDOW_MS + 1000, `expected <= 3h window, got ${expiresMs - after} ms`);
});

test("C93-W2-6B: ghNotice in lines.authorize wraps to <= 72 columns while keeping poCommand on one line and report.notices[].message raw", () => {
  const { root, prepare } = c1Fixture({ model: true, mode: "remote-tracked" });
  try {
    const longOwner = "octo-long-org-owner";
    const withRemote = (extra) => prepare({
      spawn: (cmd, args) => {
        if (cmd === "git" && args.includes("get-url")) return { status: 0, stdout: `git@github.com:${longOwner}/my-repo.git\n`, stderr: "" };
        if (cmd === "git" && args.includes("remote")) return { status: 0, stdout: "origin\n", stderr: "" };
        return { status: 1, stdout: "", stderr: "" };
      },
      ...extra,
    });

    const match = withRemote({
      ghSpawn: () => ({ status: 0, stdout: `github.com\n  ✓ Logged in to github.com account ${longOwner} (keyring)\n  - Active account: true\n`, stderr: "" }),
    });
    assert.equal(match.report.ready, true);
    const matchNotice = match.report.notices?.find((entry) => entry.code === "PUSH-GH-ACCOUNT-NOTICE");
    assert.equal(matchNotice?.message, `Notice: active gh account "${longOwner}"; GitHub remote "origin" owner "${longOwner}".`);
    assert.equal(match.lines.authorize.every((line) => line.length <= 72), true, JSON.stringify(match.lines.authorize));
    const matchSigIdx = match.lines.authorize.indexOf("Human signature: authorizes only this prepared remote push.");
    assert.ok(matchSigIdx > 1, "wrapped long notice spans multiple lines before signature");
    assert.ok(match.lines.authorize.slice(0, matchSigIdx).join(" ").includes(longOwner));

    const mismatch = withRemote({
      ghSpawn: () => ({ status: 0, stdout: "github.com\n  ✓ Logged in to github.com account octo-user (keyring)\n  - Active account: true\n", stderr: "" }),
    });
    assert.equal(mismatch.report.ready, true);
    const mismatchNotice = mismatch.report.notices?.find((entry) => entry.code === "PUSH-GH-ACCOUNT-NOTICE");
    assert.equal(
      mismatchNotice?.message,
      `Notice: active gh account "octo-user"; GitHub remote "origin" owner "${longOwner}" (differs from remote owner; switch in your terminal before pushing: gh auth switch --user ${longOwner}).`,
    );
    assert.equal(mismatch.lines.authorize.every((line) => line.length <= 72), true, JSON.stringify(mismatch.lines.authorize));
    assert.equal(mismatch.lines.authorize.some((line) => line.includes(`gh auth switch --user ${longOwner}`)), true, JSON.stringify(mismatch.lines.authorize));
    let stderr = "";
    printReport(mismatch, { write: () => {}, writeError: (text) => { stderr += text; } });
    assert.equal(stderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C94-1: sealed waived-by-po-mini close passes critic-bound-verify directly and across post-close push-setup commits", () => {
  assert.equal(typeof pushSupport.sealedMiniCloseStatus, "function");
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-c94-waived-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: repoDir, env: cleanEnv, encoding: "utf8" });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return res.stdout.trim();
  };
  const put = (rel, content) => {
    mkdirSync(dirname(join(repoDir, rel)), { recursive: true });
    writeFileSync(join(repoDir, rel), content);
  };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    put("src/auth/app.mjs", "export const ok = true;\n");
    put("project/pipeline.yaml", "mode: local-only\n");
    git("add", ".");
    git("commit", "-qm", "feat: close waived mini feature");
    const closeCommit = git("rev-parse", "HEAD");
    const closeTree = git("rev-parse", "HEAD^{tree}");

    const commonDir = join(repoDir, ".git");
    const closeDir = join(commonDir, "agent-pipeline", "publication-close", "lc-mini-c94");
    mkdirSync(join(closeDir, "evidence"), { recursive: true });
    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "waived-by-po-mini",
    }));
    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      candidateOid: closeCommit,
      candidateTree: closeTree,
      phase: "closed-local",
    }));

    assert.equal(pushSupport.sealedMiniCloseStatus({ commonDir, headCommit: closeCommit, headTree: closeTree, repoDir }), "waived-by-po-mini");
    const direct = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({
        dir: repoDir,
        gitHead: () => closeCommit,
        gitCommonDir: () => commonDir,
        readFile: (path) => {
          if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence(closeCommit));
          return readyDeps().readFile(path);
        },
        requiresPublicationReview: () => true,
        checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }),
      }),
    );
    const directCheck = direct.report.checks.find((check) => check.id === "critic-bound-verify");
    assert.equal(directCheck?.ok, true, JSON.stringify(directCheck));
    assert.equal(directCheck?.message, "mini feature closed locally with PO-waived Critic and verified Verify/Security (waived-by-po-mini)");
    assert.equal(direct.report.ready, true);

    put("project/push-threat-model.md", "# Push Threat Model\n\nScoped entry.\n");
    git("add", "project/push-threat-model.md");
    git("commit", "-qm", "docs: commit push-threat-model");
    const carryCommit = git("rev-parse", "HEAD");
    const carryTree = git("rev-parse", "HEAD^{tree}");
    assert.equal(pushSupport.sealedMiniCloseStatus({ commonDir, headCommit: carryCommit, headTree: carryTree, repoDir }), "waived-by-po-mini");
    const carried = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"],
      readyDeps({
        dir: repoDir,
        gitHead: () => carryCommit,
        gitCommonDir: () => commonDir,
        readFile: (path) => {
          if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence(carryCommit));
          return readyDeps().readFile(path);
        },
        requiresPublicationReview: () => true,
        checkCriticBoundVerify: () => ({ ok: false, code: "private-critic-binding-unavailable" }),
      }),
    );
    const carryCheck = carried.report.checks.find((check) => check.id === "critic-bound-verify");
    assert.equal(carryCheck?.ok, true, JSON.stringify(carryCheck));
    assert.equal(carryCheck?.message, "mini feature closed locally with PO-waived Critic and verified Verify/Security (waived-by-po-mini)");
    assert.equal(carried.report.ready, true);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C95-3: checkIncompleteFeatureClose blocks non-checkpoint push when coordinator lifecycle is incomplete and allows closed-local or --checkpoint", () => {
  assert.equal(typeof pushSupport.checkIncompleteFeatureClose, "function");
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-c95-inc-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd: repoDir, env: cleanEnv, encoding: "utf8" });
    assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
    return res.stdout.trim();
  };
  const put = (rel, content) => {
    mkdirSync(dirname(join(repoDir, rel)), { recursive: true });
    writeFileSync(join(repoDir, rel), content);
  };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    put("src/app.mjs", "export const ok = true;\n");
    put("project/pipeline.yaml", "mode: local-only\n");
    put("project/push-threat-model.md", "# Push Threat Model\n\nScoped entry.\n");
    git("add", ".");
    git("commit", "-qm", "feat: commit");
    const headCommit = git("rev-parse", "HEAD");
    const commonDir = join(repoDir, ".git");
    const lcDir = join(commonDir, "agent-pipeline", "publication-close", "lc-c95-inc");
    mkdirSync(lcDir, { recursive: true });
    const writeCoord = (phase) => writeFileSync(join(lcDir, "coordinator.json"), JSON.stringify({
      featureId: "feature-c95",
      lifecycleId: "lc-c95-inc",
      phase,
      architectureImpact: "architecture-conforms",
    }));

    const baseDeps = {
      dir: repoDir,
      gitHead: () => headCommit,
      gitCommonDir: () => commonDir,
      readFile: (path) => {
        if (path.endsWith("verify-latest.json")) return JSON.stringify(pushVerifyEvidence(headCommit));
        return readyDeps().readFile(path);
      },
      readState: () => ({ status: "ok", state: { activeFeature: { id: "feature-c95", planPath: "specs/feature-c95/prd.md" } } }),
      requiresPublicationReview: () => false,
      isSecurityGateActive: () => false,
    };

    for (const phase of ["tracked-close-finalized", "candidate-frozen"]) {
      writeCoord(phase);
      const blocked = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps(baseDeps));
      assert.equal(blocked.report.ready, false, `phase ${phase} should block push`);
      const check = blocked.report.checks.find((entry) => entry.id === "feature-close-complete");
      assert.equal(check?.ok, false, JSON.stringify(blocked.report.checks));
      assert.equal(check?.code, "PUSH-FEATURE-CLOSE-INCOMPLETE");
      assert.equal(check?.featureId, "feature-c95");
      assert.equal(check?.lifecycleId, "lc-c95-inc");
      assert.equal(check?.phase, phase);
      assert.match(check?.remedy ?? "", /finish-feature\.mjs --one-shot --root .* --by tester --architecture-impact architecture-conforms --resume-lifecycle-id lc-c95-inc/u);

      const checkpoint = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main", "--checkpoint"], readyDeps({ ...baseDeps, checkCheckpointDestination: () => ({ id: "checkpoint-destination", ok: true, message: "ok" }) }));
      assert.equal(checkpoint.report.checks.some((entry) => entry.code === "PUSH-FEATURE-CLOSE-INCOMPLETE"), false, "--checkpoint must not be blocked by incomplete close");
    }

    writeCoord("closed-local");
    const ready = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], readyDeps(baseDeps));
    assert.equal(ready.report.checks.some((entry) => entry.code === "PUSH-FEATURE-CLOSE-INCOMPLETE"), false);
    assert.equal(ready.report.ready, true, JSON.stringify(ready.report.checks));

    // When closedFeatures[-1] names a terminal lifecycle, an unrelated older incomplete lifecycle does not block
    writeCoord("tracked-close-finalized");
    const doneDir = join(commonDir, "agent-pipeline", "publication-close", "lc-c95-done");
    mkdirSync(doneDir, { recursive: true });
    writeFileSync(join(doneDir, "coordinator.json"), JSON.stringify({ featureId: "feature-c95", lifecycleId: "lc-c95-done", phase: "closed-local" }));
    assert.equal(
      pushSupport.checkIncompleteFeatureClose(repoDir, {
        commonDir,
        by: "tester",
        stateRead: { status: "ok", state: { closedFeatures: [{ id: "feature-c95", coordinatorClose: { lifecycleId: "lc-c95-done" } }] } },
      }),
      null,
    );
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C102-W5: pushPrepareReport honors gates.signature_wait auto (default) and off (pipeline.user.yaml and PIPELINE_SIGNATURE_WAIT=off) with <= 72 col lines", () => {
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-waiter-"));
  const prevEnv = process.env.PIPELINE_SIGNATURE_WAIT;
  try {
    delete process.env.PIPELINE_SIGNATURE_WAIT;
    const deps = readyDeps({ dir: repoDir });

    const autoRes = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
    assert.equal(autoRes.report.ready, true);
    assert.equal(autoRes.report.awaitSignature.signatureWaitMode, "auto");
    assert.match(autoRes.lines.awaitProof, /proof-wait\.mjs[\s\S]*run_in_background: true[\s\S]*WaitMsBeforeAsync: 500[\s\S]*exec_command[\s\S]*approve-push/u);
    assert.match(autoRes.lines.signAndWait, /Signing command & Waiter v2[\s\S]*Step: human authorize-critical[\s\S]*proof-wait\.mjs[\s\S]*approve-push/u);
    let autoStderr = "";
    printReport(autoRes, { write: () => {}, writeError: (t) => { autoStderr += t; } });
    assert.equal(autoStderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, autoStderr);

    writeFileSync(join(repoDir, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
    const yamlOff = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
    assert.equal(yamlOff.report.ready, true);
    assert.equal(yamlOff.report.awaitSignature.signatureWaitMode, "off");
    assert.match(yamlOff.lines.awaitProof, /wait for the PO's chat reply[\s\S]*never launch proof-wait\.mjs/u);
    assert.match(yamlOff.lines.signAndWait, /Signing command \(hand verbatim to the PO, then stop your turn\):[\s\S]*After the PO replies in chat[\s\S]*run approve-push\./u);
    assert.doesNotMatch(yamlOff.lines.signAndWait, /proof-wait\.mjs|run_in_background|WaitMsBeforeAsync|exec_command/u);
    let offStderr = "";
    printReport(yamlOff, { write: () => {}, writeError: (t) => { offStderr += t; } });
    assert.equal(offStderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, offStderr);

    process.env.PIPELINE_SIGNATURE_WAIT = "auto";
    const envAuto = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
    assert.equal(envAuto.report.awaitSignature.signatureWaitMode, "auto");
    assert.match(envAuto.lines.awaitProof, /proof-wait\.mjs/u);

    rmSync(join(repoDir, "pipeline.user.yaml"), { force: true });
    process.env.PIPELINE_SIGNATURE_WAIT = "off";
    const envOff = pushPrepareReport(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/main"], deps);
    assert.equal(envOff.report.awaitSignature.signatureWaitMode, "off");
    assert.match(envOff.lines.awaitProof, /never launch proof-wait\.mjs/u);
  } finally {
    if (prevEnv === undefined) delete process.env.PIPELINE_SIGNATURE_WAIT;
    else process.env.PIPELINE_SIGNATURE_WAIT = prevEnv;
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C103-S4 (1): parseArgs PR-merge flags, defaults, refusals, and legacy shape preservation", () => {
  const legacy = parseArgs(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/x"]);
  assert.deepEqual(legacy, { by: "tester", remote: "origin", destination: "refs/heads/feat/x" });
  assert.deepEqual(pushSupport.buildPrMergePrepareFlags(legacy), []);

  const defaulted = parseArgs(["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/x", "--pr-merge"]);
  assert.deepEqual(defaulted, {
    by: "tester",
    remote: "origin",
    destination: "refs/heads/feat/x",
    prMerge: true,
    prBase: "refs/heads/main",
    mergeMethod: "merge",
    deleteRemoteBranch: false,
  });
  assert.deepEqual(pushSupport.buildPrMergePrepareFlags(defaulted), [
    "--pr-base", "refs/heads/main",
    "--merge-method", "merge",
    "--delete-remote-branch", "false",
  ]);

  const custom = parseArgs([
    "--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/x",
    "--pr-base", "refs/heads/release", "--merge-method", "squash", "--delete-remote-branch", "true",
  ]);
  assert.deepEqual(custom, {
    by: "tester",
    remote: "origin",
    destination: "refs/heads/feat/x",
    prMerge: true,
    prBase: "refs/heads/release",
    mergeMethod: "squash",
    deleteRemoteBranch: true,
  });

  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--checkpoint", "--pr-merge"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--checkpoint", "--pr-base", "refs/heads/main"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--merge-method", "squash"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--delete-remote-branch", "true"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--pr-merge", "--merge-method", "fast-forward"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--pr-merge", "--delete-remote-branch", "yes"]).error);
  assert.ok(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/feat/x", "--pr-merge", "--pr-base", "main"]).error);
  assert.match(parseArgs(["--by", "t", "--remote", "origin", "--destination", "refs/heads/main", "--pr-merge", "--pr-base", "refs/heads/main"]).error, /PR-MERGE-SELF-TARGET/u);
});

test("C103-S4 (2): pushPrepareReport with --pr-merge wires subjectFile, PUSH_PR_MERGE_PURPOSE_KIND, approve-push flags, and prMergeFollowOn", () => {
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-pr-merge-sig-"));
  try {
    const subjectSha = "b".repeat(64);
    const prMerge = {
      schema: "pipeline.pr-merge-binding.v1",
      baseRef: "refs/heads/main",
      mergeMethod: "squash",
      deleteRemoteBranch: true,
      repositoryFingerprint: "c".repeat(64),
    };
    const subjectObj = {
      sourceCommit: HEAD,
      remote: "origin",
      destination: "refs/heads/feat/x",
      threatModel: { path: "project/push-threat-model.md", sha256: "d".repeat(64) },
      prMerge,
    };
    let seenSubjectArgv = null;
    let seenSubjectFile = null;
    const res = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/x", "--pr-merge", "--merge-method", "squash", "--delete-remote-branch", "true"],
      readyDeps({
        dir: repoDir,
        pipelineStateRun: (argv) => {
          seenSubjectArgv = argv;
          console.log(JSON.stringify({ schema: "pipeline.push-subject-preview.v1", subject: subjectObj, subjectSha256: subjectSha }));
          return 0;
        },
        authorizeCriticalPushCommand: ({ repoRoot, featureId, plan, spec, subjectSha256, expiresAt, subjectFile }) => {
          seenSubjectFile = subjectFile;
          return {
            executable: "node",
            argv: [
              "/plugin-root/scripts/po-human-approval.mjs", "authorize-critical",
              "--repo-root", repoRoot, "--feature-id", featureId,
              "--plan", plan, "--spec", spec, "--kind", "push",
              ...(subjectFile ? ["--subject", subjectFile] : []),
              "--subject-sha256", subjectSha256, "--expires-at", expiresAt,
            ],
          };
        },
      }),
    );
    assert.equal(res.report.ready, true);
    assert.deepEqual(seenSubjectArgv.slice(-6), ["--pr-base", "refs/heads/main", "--merge-method", "squash", "--delete-remote-branch", "true"]);
    assert.equal(seenSubjectFile, `scratch/push-pr-merge-subject-${subjectSha.slice(0, 16)}.json`);
    assert.deepEqual(JSON.parse(readFileSync(join(repoDir, seenSubjectFile), "utf8")), subjectObj);
    assert.equal(res.report.signaturePurpose.kind, "push-pr-merge");
    assert.deepEqual(res.report.prMerge, prMerge);
    const unwrapPosix = (s) => s.replace(/'\r?\nCMD=\$\{CMD\}'/gu, "");
    const approveJoined = unwrapPosix(res.lines.approvePush.join("\n"));
    assert.match(approveJoined, /--pr-base[\s\S]*refs\/heads\/main[\s\S]*--merge-method[\s\S]*squash[\s\S]*--delete-remote-branch[\s\S]*true/u);
    assert.match(unwrapPosix(res.lines.prMergeFollowOn.prCreate), /gh pr create --base main --head feat\/x/u);
    assert.match(unwrapPosix(res.lines.prMergeFollowOn.prMergeExecute), /pr-merge-executor\.mjs[\s\S]*execute[\s\S]*--head-ref[\s\S]*refs\/heads\/feat\/x[\s\S]*--base-ref[\s\S]*refs\/heads\/main[\s\S]*--merge-method[\s\S]*squash[\s\S]*--delete-remote-branch[\s\S]*true/u);

    let stderrOut = "";
    printReport(res, { write: () => {}, writeError: (t) => { stderrOut += t; } });
    assert.equal(stderrOut.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, stderrOut);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C103-S4 (4): Waiter v2 auto guidance instructs visible signature-detected acknowledgement line before next tool call", async () => {
  const { CODEX_WAIT_ROUTE, pushPrepareWaitGuidance, awaitSignatureFields } = await import("../lib/signed-proof-wait.mjs");
  const codexAuto = CODEX_WAIT_ROUTE(570, "auto");
  assert.match(codexAuto, /proof-present[\s\S]*Signature detected/u);
  const guideAuto = pushPrepareWaitGuidance({ mode: "auto", proofPath: "scratch/critical-push-proof-0123456789ab.json", seconds: 570 });
  assert.match(guideAuto.stderrLines.join("\n"), /Signature detected/u);
  assert.match(guideAuto.hint, /Signature detected/u);
  const fields = awaitSignatureFields({ root: "/p", proofPath: "scratch/critical-push-proof-0123456789ab.json", seconds: 570, signatureWaitMode: "auto" });
  assert.match(fields.afterSigning, /Signature detected/u);
});

test("C103-S4 (3): pushPrepareReport in chat mode with --pr-merge binds report.prMerge, approve-push flags, and prMergeFollowOn", () => {
  const repoDir = mkdtempSync(join(SCRATCH, "push-prepare-pr-merge-chat-"));
  try {
    const bound = {
      schema: "pipeline.pr-merge-binding.v1",
      baseRef: "refs/heads/main",
      mergeMethod: "rebase",
      deleteRemoteBranch: false,
      repositoryFingerprint: "e".repeat(64),
    };
    const res = pushPrepareReport(
      ["--by", "tester", "--remote", "origin", "--destination", "refs/heads/feat/chat", "--pr-merge", "--merge-method", "rebase"],
      readyDeps({
        dir: repoDir,
        readHumanApprovalMode: () => ({ mode: "chat", scope: "global" }),
        resolvePrMergeBindingForPush: () => ({ ok: true, prMerge: bound }),
      }),
    );
    assert.equal(res.report.ready, true);
    assert.deepEqual(res.report.prMerge, bound);
    const unwrapPosix = (s) => s.replace(/'\r?\nCMD=\$\{CMD\}'/gu, "");
    const approveJoined = unwrapPosix(res.lines.approvePush.join("\n"));
    assert.match(approveJoined, /--pr-base[\s\S]*refs\/heads\/main[\s\S]*--merge-method[\s\S]*rebase[\s\S]*--delete-remote-branch[\s\S]*false/u);
    assert.match(unwrapPosix(res.lines.prMergeFollowOn.prCreate), /gh pr create --base main --head feat\/chat/u);
    assert.match(unwrapPosix(res.lines.prMergeFollowOn.prMergeExecute), /pr-merge-executor\.mjs[\s\S]*execute[\s\S]*--merge-method[\s\S]*rebase/u);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("AGY-06: formatCriticBoundVerifyRemedy prepends carry-forward instruction and RE-CONSUMED-PACKAGE-PASS warning for closed features", async () => {
  const { formatCriticBoundVerifyRemedy } = await import("../lib/push-prepare-core.mjs");
  assert.equal(typeof formatCriticBoundVerifyRemedy, "function");

  const closedRemedy = formatCriticBoundVerifyRemedy({
    bases: [{ featureId: "feat-closed", lastRegisteredRound: 2, lastRegisteredCandidate: "a".repeat(40) }],
    closedFeatureIds: ["feat-closed"],
  });
  assert.match(closedRemedy, /^For already-closed feature feat-closed, refresh release Verify evidence via carry-forward instead of starting a new Critic round \(a fresh Critic round on a consumed passed package refuses RE-CONSUMED-PACKAGE-PASS\): node \$\{PIPELINE_PLUGIN_ROOT\}\/scripts\/verify-evidence-producer\.mjs --root <root> --mode release --critic-packet-id <last-passed-packet-id> --critic-evidence-feature-id feat-closed --out evidence\/verify-latest\.json\. /u);
  assert.match(closedRemedy, /critic-dispatch-preflight\.mjs/u);
  assert.match(closedRemedy, /approve-residual-acceptance --by <name> --critic-packet <packet-id>/u);
  assert.doesNotMatch(closedRemedy, /[\r\n]/u);

  const openRemedy = formatCriticBoundVerifyRemedy({
    bases: [{ featureId: "feat-open", lastRegisteredRound: 1, lastRegisteredCandidate: "b".repeat(40) }],
    closedFeatureIds: ["feat-closed"],
  });
  assert.doesNotMatch(openRemedy, /RE-CONSUMED-PACKAGE-PASS|For already-closed feature/u);
  assert.match(openRemedy, /^run node \$\{PIPELINE_PLUGIN_ROOT\}\/scripts\/critic-dispatch-preflight\.mjs/u);
  assert.doesNotMatch(openRemedy, /[\r\n]/u);
});

test("C109 (CX-7): resolveVerifyRemedy prints exact Critic-bound release verify command for a closed feature after repository-mode-promote", () => {
  const dir = mkdtempSync(join(tmpdir(), "c109-cx7-remedy-"));
  try {
    const packetId = "a".repeat(32);
    const lifecycleId = "b".repeat(64);
    mkdirSync(join(dir, ".git", "agent-pipeline", "critic-verify-lifecycle"), { recursive: true });
    mkdirSync(join(dir, "project"), { recursive: true });
    mkdirSync(join(dir, "specs", "feat-closed", "evidence"), { recursive: true });
    writeFileSync(join(dir, "project", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: null,
      closedFeatures: [{ id: "feat-closed", closedAt: "2026-12-14T22:00:00Z" }],
    }));
    writeFileSync(join(dir, "specs", "feat-closed", "evidence", "audit-request.json"), JSON.stringify({
      criticVerifyLifecycleId: lifecycleId,
    }));
    writeFileSync(join(dir, ".git", "agent-pipeline", "critic-verify-lifecycle", `${lifecycleId}.json`), JSON.stringify({
      critic: { packetId },
    }));
    const remedy = resolveVerifyRemedy(dir, "evidence/verify-latest.json", {
      spawn: () => ({ status: 0, stdout: ".git\n", stderr: "" }),
    });
    assert.match(remedy, new RegExp(`"--mode" "release" "--critic-packet-id" "${packetId}" "--critic-evidence-feature-id" "feat-closed" "--out" "evidence/verify-latest\\.json"`, "u"));
    assert.doesNotMatch(remedy, /--prepare|Finish the feature close first/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C110 (W3-C): checkPushThreatModel missing-file remedy uses consumer-safe <plugin-root> path rather than source plugins/pipeline-core", () => {
  const dir = mkdtempSync(join(tmpdir(), "c110-w3c-threat-"));
  try {
    const res = checkPushThreatModel(dir, { loadManifestSafe: () => ({}), exists: () => false });
    assert.equal(res.ok, false);
    assert.match(res.remedy, /^node <plugin-root>\/scripts\/pipeline-state\.mjs materialize-push-threat-model/u);
    assert.doesNotMatch(res.remedy, /plugins\/pipeline-core\//u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
