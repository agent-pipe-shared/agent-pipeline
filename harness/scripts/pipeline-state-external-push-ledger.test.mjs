#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pipeline-state-external-push-ledger.test.mjs — PHX-2 write-side coverage for
 * `pipeline-state.mjs`'s `approve-push` external push-ledger consult (design doc §2).
 *
 * SIBLING FILE, NOT AN EDIT TO `harness/scripts/pipeline-state.test.mjs` -- that file is
 * `.claude/guard-config.json` `protectedTestPaths` rule TP-5, enforced live by
 * `guard-testpath.mjs`'s Edit/Write PreToolUse guard with no in-session override available
 * while `gates.push_approval` is `signature` (this repo's configured value). Confirmed
 * empirically before writing this file (WP5-phx2-implementation), same reasoning as
 * `guard-push-external-ledger.test.mjs`'s own header. This filename does not match TP-5's
 * regex (confirmed by piping it into guard-testpath.mjs directly before creating the file).
 *
 * Reuses `critical-human-proof-gate.test.mjs`'s established in-process fixture shape
 * (`run(argv, deps)` with injected `dir`/`now`/`gitHead`/`gitCandidate`, a real
 * `createCriticalActionApprovalRequest`/Ed25519 signature pair) rather than a full real-git
 * end-to-end subprocess -- `gitHead`/`gitCandidate` are already an injectable seam for
 * exactly this purpose. `discoverRepository(dir, ...)` (this dispatch's new call) is NOT
 * behind that seam, so `dir` is a REAL git repository (one commit) in every case except the
 * one deliberately testing the topology-unresolved path.
 *
 * Run: node harness/scripts/pipeline-state-external-push-ledger.test.mjs
 * Exit: 0 = all cases pass · 1 = at least one case failed.
 *
 * Hermetics: every case that needs a `.pipeline/push-ledger` ledger passes an explicit
 * `rootDir`/HOME override to a fresh temp directory, never this machine's real `$HOME`.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { createCriticalActionApprovalRequest, criticalActionSubjectSha256 } from "../../plugins/pipeline-core/lib/critical-action-approval-request.mjs";
import { discoverRepository } from "../../plugins/pipeline-core/lib/worktree-lifecycle.mjs";
import { derivePoGateRepositoryFingerprint } from "../../plugins/pipeline-core/lib/po-gate-authority.mjs";
import { appendExternalPushLedgerConsumption } from "../../plugins/pipeline-core/lib/external-push-ledger.mjs";
import { run } from "./pipeline-state.mjs";

// D206: the approval and the proof consumption are read through the private-store owner (dynamic import + fallbacks: against a
// build without the store the cases still load and fail on their assertions rather than at link time).
const {
  withPrivateCriticalApprovals = (state) => state,
  resolveCriticalApprovalCommonDir = () => null,
  isCriticalProofConsumedPrivately = () => false,
} = await import("../../plugins/pipeline-core/lib/critical-action-authorization.mjs");

let passed = 0;
let failed = 0;
const fixtureRoots = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}: ${error.stack || error.message}`);
  }
}

function freshRoot(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `ps-xledger-${prefix}-`));
  fixtureRoots.push(dir);
  return dir;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result;
}

function gitInit(dir) {
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "fixture@example.invalid"]);
  git(dir, ["config", "user.name", "Fixture"]);
  writeFileSync(join(dir, "README.md"), "fixture\n");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-q", "-m", "init"]);
}

const NOW = "2026-08-07T00:00:00.000Z";
const PLAN_SHA = createHash("sha256").update("plan").digest("hex");
const SPEC_SHA = createHash("sha256").update("spec").digest("hex");

/**
 * Builds a full, ready-to-consume approve-push proof bundle plus the local state/policy
 * fixtures it binds to, mirroring `critical-human-proof-gate.test.mjs`'s established shape.
 */
function proofBundle(dir, { candidate, remote = "origin", destination = "refs/heads/main", featureId = "fixture-feature" } = {}) {
  const external = freshRoot("external");
  mkdirSync(join(dir, "project"), { recursive: true });
  // Nova's `approve-push` resolves the threat-model artifact itself at the fixed
  // conventional path `project/push-threat-model.md` (resolvePushThreatModelArtifact /
  // PUSH_THREAT_MODEL_DEFAULT_PATH) rather than accepting a caller-supplied threat-model
  // binding -- this fixture must therefore materialize the artifact at that exact path so
  // the request's `subjectSha256` (computed below) matches what `approve-push` itself
  // recomputes when it verifies the proof.
  const threatModelBody = "fixture threat model\n";
  writeFileSync(join(dir, "project", "push-threat-model.md"), threatModelBody);
  const threatModel = {
    path: "project/push-threat-model.md",
    sha256: createHash("sha256").update(threatModelBody).digest("hex"),
  };
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const publicKeySha256 = createHash("sha256").update(publicKey).digest("hex");
  writeFileSync(join(dir, "project", "critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v1",
    requiredKinds: ["push", "deploy", "publication"],
    trustAnchor: { keyReference: "test-key", publicKeySha256 },
  }));
  writeFileSync(join(dir, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    activeFeature: { id: featureId, planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
  }, null, 2));
  const subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, remote, destination, threatModel } });
  const request = createCriticalActionApprovalRequest({
    candidate, featureId, planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"),
    action: { kind: "push", subjectSha256, expiresAt: "2099-01-01T00:00:00.000Z" },
  });
  const authority = { keyReference: "test-key", publicKeySha256 };
  const proof = {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: request.approvalIntent.sha256,
    keyReference: "test-key",
    publicKey,
    signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64"),
  };
  const proofSha256 = createHash("sha256").update(canonicalJson(proof)).digest("hex");
  const requestPath = join(external, "request.json");
  const authorityPath = join(external, "authority.json");
  const proofPath = join(external, "proof.json");
  writeFileSync(requestPath, JSON.stringify(request));
  writeFileSync(authorityPath, JSON.stringify(authority));
  writeFileSync(proofPath, JSON.stringify(proof));
  return {
    argv: ["approve-push", "--by", "PO", "--remote", remote, "--destination", destination, "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath],
    proofSha256,
  };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function deps(dir, home, candidate) {
  return {
    dir, now: () => NOW, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }),
    // approve-push's own git calls (lines ~1592-1593) are unrelated to discoverRepository --
    // HOME/USERPROFILE below is what routes appendExternalPushLedgerConsumption's default
    // rootDir away from this machine's real home directory.
    env: { ...process.env, HOME: home, USERPROFILE: home },
  };
}

function writeGate(dir, value) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pipeline.user.yaml"), `schema: "pipeline.user.v1"\ngates:\n  push_external_ledger: "${value}"\n`);
  git(dir, ["add", "pipeline.user.yaml"]);
  git(dir, ["commit", "-q", "-m", "gates"]);
}

// `run()` reads process.env directly in a few unrelated helper paths, but the write-side
// integration under test reads HOME strictly through `homedir()` -- overriding process.env
// for the duration of each in-process call is simplest and is undone immediately after.
function callApprove(argv, injected) {
  const savedHome = process.env.HOME;
  const savedUserProfile = process.env.USERPROFILE;
  process.env.HOME = injected.env.HOME;
  process.env.USERPROFILE = injected.env.USERPROFILE;
  try {
    const captured = [];
    const originalLog = console.log;
    const originalError = console.error;
    console.log = (...args) => captured.push({ stream: "log", text: args.join(" ") });
    console.error = (...args) => captured.push({ stream: "error", text: args.join(" ") });
    let code;
    try {
      code = run(argv, injected);
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
    return { code, output: captured };
  } finally {
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    if (savedUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedUserProfile;
  }
}

const CANDIDATE = { commit: "a".repeat(40), tree: "b".repeat(40) };

// ---- baseline: no gates.push_external_ledger configured -> unaffected, success line reached
check("PSXL01 approve-push succeeds and reaches the success line when the gate is not configured", () => {
  const dir = freshRoot("baseline");
  gitInit(dir);
  const home = freshRoot("home-baseline");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  const result = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(result.code, 0);
  assert.ok(result.output.some((entry) => entry.text.startsWith('Push approved by "PO"')));
});

// ---- gate required, first use in this repository -> ledger file created, success reached --
check("PSXL02 approve-push writes a fresh external ledger record on first use and still succeeds", () => {
  const dir = freshRoot("first-use");
  gitInit(dir);
  writeGate(dir, "required");
  const home = freshRoot("home-first-use");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  const result = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(result.code, 0);
  assert.ok(result.output.some((entry) => entry.text.startsWith('Push approved by "PO"')));
  const repo = discoverRepository(dir);
  const fp = derivePoGateRepositoryFingerprint({ gitCommonDir: repo.commonDir, primaryRoot: repo.primaryRoot });
  const record = JSON.parse(readFileSync(join(home, ".pipeline", "push-ledger", fp, `${bundle.proofSha256}.json`), "utf8"));
  assert.equal(record.repositoryFingerprint, fp);
  assert.equal(record.proofSha256, bundle.proofSha256);
});

// ---- gate required, external ledger already has this exact proof (git-level-replay -------
// scenario the design exists to defend against: local state has NEVER consumed it, so the
// pre-existing CRITICAL-PROOF-REPLAY guard does not fire, but the external ledger already
// does -- ALREADY-CONSUMED refuses the command, and the success line is provably unreachable.
check("PSXL03 approve-push refuses with ALREADY-CONSUMED when the external ledger already has this proof, even though local state does not, and the success line is not reached", () => {
  const dir = freshRoot("already-consumed");
  gitInit(dir);
  writeGate(dir, "required");
  const home = freshRoot("home-already-consumed");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  const repo = discoverRepository(dir);
  const fp = derivePoGateRepositoryFingerprint({ gitCommonDir: repo.commonDir, primaryRoot: repo.primaryRoot });
  const seeded = appendExternalPushLedgerConsumption({ repositoryFingerprint: fp, proofSha256: bundle.proofSha256, consumedAt: NOW, rootDir: home });
  assert.equal(seeded.ok, true);
  const result = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(result.code, 2);
  assert.ok(result.output.some((entry) => entry.stream === "error" && entry.text.includes("PUSH-EXTERNAL-LEDGER-ALREADY-CONSUMED")));
  assert.ok(!result.output.some((entry) => entry.text.startsWith('Push approved by "PO"')), "success line must be unreachable");
  // D206 restatement. OLD intent: "the local write already happened (design §4: the two writes are not one transaction)" --
  // the tracked state file held the approval although the external ledger refused afterwards. NEW intent (same: a replay seen
  // only by the external ledger is refused and the success line stays unreachable): the external-ledger replay is now refused
  // BEFORE anything is written, which is stricter -- no approval and no proof consumption exist anywhere (read through the
  // private-store owner, never by opening store files), and the tracked state file is untouched.
  const finalState = JSON.parse(readFileSync(join(dir, "project", "pipeline-state.json"), "utf8"));
  assert.equal(finalState.pushApproval, undefined, "D206: the tracked state file must not receive the approval");
  const stored = withPrivateCriticalApprovals(finalState, dir);
  assert.equal(stored.pushApproval?.lastApproved, undefined, "a replay refused by the external ledger must record no approval");
  assert.equal(isCriticalProofConsumedPrivately(resolveCriticalApprovalCommonDir(dir), bundle.proofSha256), false, "a refused replay must not burn the private marker either");
});

// ---- gate required, ledger directory unwritable -> WRITE-FAILED, success unreachable ------
check("PSXL04 approve-push refuses with WRITE-FAILED on a genuine filesystem condition, and the success line is not reached", () => {
  if (process.platform === "win32") return; // POSIX permission-bit semantics only
  if (typeof process.getuid === "function" && process.getuid() === 0) return; // root ignores mode bits
  const dir = freshRoot("write-failed");
  gitInit(dir);
  writeGate(dir, "required");
  const home = freshRoot("home-write-failed");
  const ledgerRoot = join(home, ".pipeline", "push-ledger");
  mkdirSync(ledgerRoot, { recursive: true, mode: 0o700 });
  chmodSync(ledgerRoot, 0o500); // read+execute, no write
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  let result;
  try {
    result = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  } finally {
    chmodSync(ledgerRoot, 0o700);
  }
  assert.equal(result.code, 2);
  assert.ok(result.output.some((entry) => entry.stream === "error" && entry.text.includes("PUSH-EXTERNAL-LEDGER-WRITE-FAILED")));
  assert.ok(!result.output.some((entry) => entry.text.startsWith('Push approved by "PO"')), "success line must be unreachable");
  // D206 restatement. OLD intent: the local (tracked) approval had already been written when the ledger append failed (the two
  // writes are not one transaction). NEW intent (same): the approval is durably recorded -- now in the private store, read
  // through its owner -- the tracked file is untouched, and because the proof is consumed privately a retry of the same proof is
  // a replay and stays refused (fail closed; recovery is a fresh signing ceremony).
  const finalState = JSON.parse(readFileSync(join(dir, "project", "pipeline-state.json"), "utf8"));
  assert.equal(finalState.pushApproval, undefined, "D206: the tracked state file must not receive the approval");
  const stored = withPrivateCriticalApprovals(finalState, dir);
  assert.equal(stored.pushApproval.lastApproved.forCommit, CANDIDATE.commit);
  assert.equal(isCriticalProofConsumedPrivately(resolveCriticalApprovalCommonDir(dir), bundle.proofSha256), true);
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 2);
  assert.ok(retry.output.some((entry) => entry.stream === "error" && entry.text.includes("CRITICAL-PROOF-REPLAY")), JSON.stringify(retry.output));
});

// ---- gate required, dir is not a real git repository -> TOPOLOGY-UNRESOLVED ---------------
check("PSXL05 approve-push refuses with PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED when discoverRepository cannot resolve the repository, and the success line is not reached", () => {
  const dir = freshRoot("no-git");
  mkdirSync(dir, { recursive: true }); // no `git init` at all
  const home = freshRoot("home-no-git");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  writeFileSync(join(dir, "pipeline.user.yaml"), 'schema: "pipeline.user.v1"\ngates:\n  push_external_ledger: "required"\n');
  const result = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(result.code, 2);
  // The State authority route resolves the repository before the local write, so a non-repository now stops there
  // (WT-GIT-FAILED); the ledger-side TOPOLOGY-UNRESOLVED refusal is only the later same-failure backstop.
  assert.ok(result.output.some((entry) => entry.stream === "error" && /PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED|State authority route unavailable \(WT-GIT-FAILED\)/u.test(entry.text)), JSON.stringify(result.output));
  assert.ok(!result.output.some((entry) => entry.text.startsWith('Push approved by "PO"')), "success line must be unreachable");
});

// ---- C68C: the C68 D1 (X4) "already recorded" answer never skips the external ledger -------------
// The private store and the external ledger are two consumption records of one proof (the second is what makes a proof single-use
// across clones, PHX-2). A retry may answer "already recorded" with exit 0 only when the gate is off or the external ledger holds
// this proof for this repository fingerprint.
const ALREADY_RECORDED = "push: already recorded";
const answeredAlreadyRecorded = (result) => result.output.some((entry) => entry.stream === "log" && entry.text.startsWith(ALREADY_RECORDED));
const ledgerFileFor = (dir, home, proofSha256) => {
  const repo = discoverRepository(dir);
  const fp = derivePoGateRepositoryFingerprint({ gitCommonDir: repo.commonDir, primaryRoot: repo.primaryRoot });
  return { fp, path: join(home, ".pipeline", "push-ledger", fp, `${proofSha256}.json`) };
};

// The half-written state: the private store holds approval and proof consumption, the external ledger does not (a genuine
// filesystem write failure on the ledger root). Returns null where mode bits do not apply (same skips as PSXL04).
function halfWritten(prefix) {
  if (process.platform === "win32") return null;
  if (typeof process.getuid === "function" && process.getuid() === 0) return null;
  const dir = freshRoot(`${prefix}-repo`);
  gitInit(dir);
  writeGate(dir, "required");
  const home = freshRoot(`${prefix}-home`);
  const ledgerRoot = join(home, ".pipeline", "push-ledger");
  mkdirSync(ledgerRoot, { recursive: true, mode: 0o700 });
  chmodSync(ledgerRoot, 0o500);
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  let first;
  try {
    first = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  } finally {
    chmodSync(ledgerRoot, 0o700);
  }
  assert.equal(first.code, 2);
  assert.ok(first.output.some((entry) => entry.stream === "error" && entry.text.includes("PUSH-EXTERNAL-LEDGER-WRITE-FAILED")));
  assert.equal(isCriticalProofConsumedPrivately(resolveCriticalApprovalCommonDir(dir), bundle.proofSha256), true, "the half-written state: the private store holds the consumption");
  assert.equal(existsSync(ledgerFileFor(dir, home, bundle.proofSha256).path), false, "the half-written state: the external ledger lacks the proof");
  return { dir, home, bundle };
}

check("PSXL06 a retry in the half-written state (private store written, external ledger missing) never answers already recorded, and does not complete the ledger append", () => {
  const state = halfWritten("half-retry");
  if (state === null) return;
  const { dir, home, bundle } = state;
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 2, JSON.stringify(retry.output));
  assert.equal(answeredAlreadyRecorded(retry), false, "no already-recorded answer without the ledger entry");
  assert.ok(retry.output.some((entry) => entry.stream === "error" && entry.text.includes("CRITICAL-PROOF-REPLAY")), JSON.stringify(retry.output));
  assert.ok(retry.output.some((entry) => entry.stream === "error" && entry.text.includes("PUSH-EXTERNAL-LEDGER-MISSING")), "the refusal names that the ledger lacks the proof");
  assert.ok(!retry.output.some((entry) => entry.text.startsWith('Push approved by "PO"')), "success line must be unreachable");
  assert.equal(existsSync(ledgerFileFor(dir, home, bundle.proofSha256).path), false, "a retry must not append the ledger entry (recovery is a fresh signing ceremony)");
  // And it stays refused on every further retry.
  const again = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(again.code, 2);
  assert.equal(answeredAlreadyRecorded(again), false);
});

check("PSXL07 the identical request after a successful full write (private store and external ledger) still answers already recorded with exit 0 and changes nothing", () => {
  const dir = freshRoot("full-retry");
  gitInit(dir);
  writeGate(dir, "required");
  const home = freshRoot("home-full-retry");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  const first = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(first.code, 0);
  const { path } = ledgerFileFor(dir, home, bundle.proofSha256);
  const ledgerBefore = readFileSync(path, "utf8");
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 0, JSON.stringify(retry.output));
  assert.equal(answeredAlreadyRecorded(retry), true, JSON.stringify(retry.output));
  assert.ok(!retry.output.some((entry) => entry.text.startsWith('Push approved by "PO"')), "nothing is approved a second time");
  assert.equal(readFileSync(path, "utf8"), ledgerBefore, "the ledger entry is byte-identical");
});

check("PSXL08 with the external ledger gate off the identical request still answers already recorded with exit 0 (the C68 D1 X4 behaviour)", () => {
  const dir = freshRoot("off-retry");
  gitInit(dir);
  const home = freshRoot("home-off-retry");
  const bundle = proofBundle(dir, { candidate: CANDIDATE });
  assert.equal(callApprove(bundle.argv, deps(dir, home, CANDIDATE)).code, 0);
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 0, JSON.stringify(retry.output));
  assert.equal(answeredAlreadyRecorded(retry), true);
  assert.equal(existsSync(join(home, ".pipeline", "push-ledger")), false, "gate off: no external ledger is written");
});

check("PSXL09 in the half-written state, once the external ledger holds this proof for this repository the identical request answers already recorded with exit 0", () => {
  const state = halfWritten("half-seeded");
  if (state === null) return;
  const { dir, home, bundle } = state;
  const { fp } = ledgerFileFor(dir, home, bundle.proofSha256);
  assert.equal(appendExternalPushLedgerConsumption({ repositoryFingerprint: fp, proofSha256: bundle.proofSha256, consumedAt: NOW, rootDir: home }).ok, true);
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 0, JSON.stringify(retry.output));
  assert.equal(answeredAlreadyRecorded(retry), true);
});

check("PSXL10 in the half-written state a ledger entry that does not read back as this proof for this repository is no evidence: the retry stays refused", () => {
  const state = halfWritten("half-corrupt");
  if (state === null) return;
  const { dir, home, bundle } = state;
  const { path } = ledgerFileFor(dir, home, bundle.proofSha256);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "not a ledger record\n");
  const retry = callApprove(bundle.argv, deps(dir, home, CANDIDATE));
  assert.equal(retry.code, 2, JSON.stringify(retry.output));
  assert.equal(answeredAlreadyRecorded(retry), false);
  assert.ok(retry.output.some((entry) => entry.stream === "error" && entry.text.includes("CRITICAL-PROOF-REPLAY")), JSON.stringify(retry.output));
  assert.equal(readFileSync(path, "utf8"), "not a ledger record\n", "the refused retry does not touch the ledger");
});

for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true });
console.log(`\n${passed}/${passed + failed} checks passed.`);
process.exit(failed === 0 ? 0 : 1);
