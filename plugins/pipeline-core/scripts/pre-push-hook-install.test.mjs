#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pre-push-hook-install.test.mjs — NVA-PREPUSH-1. Covers: stdin ref-update parsing
 * (incl. the delete case), the fail-closed "cannot evaluate" branches of the generated
 * hook, a satisfied gate allowing the push, refusal to overwrite a foreign hook, and
 * the durable per-push record being written for both verdicts.
 *
 * Run: node plugins/pipeline-core/scripts/pre-push-hook-install.test.mjs
 * Exit: 0 = all cases pass · 1 = at least one case failed (failure list on stdout).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, existsSync, chmodSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { criticalActionSha256, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { createPoApprovalIntent } from "../lib/po-approval-proof.mjs";
import { inspectGitHookSourceSnapshot } from "../lib/git-hook-runtime-snapshot.mjs";
import { writeCriticalApproval } from "../lib/critical-action-authorization.mjs";

import {
  renderShim,
  renderImpl,
  planInstall,
  applyInstall,
  planRemoval,
  applyRemoval,
  planDecline,
  applyDecline,
  DECLINE_MARKER_SCHEMA,
} from "./pre-push-hook-install.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

// TR-J-T3c (TOILRES T44/T58, the shape committed for the commit-msg install test in 0ad7ab3df): applyInstall
// inventories the plugin root twice (publishGitHookRuntimeSnapshot), so a parallel writer into the LIVE tree fails
// these cases with GHS-SOURCE-DRIFT. The suite therefore snapshots a frozen copy of the plugin root, made once at
// load and removed in after(); the lib dir, the snapshot inspections and the spawned installers all point at it.
const LIVE_PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FROZEN_PLUGIN_ROOT = realpathSync.native(mkdtempSync(join(realpathSync.native(tmpdir()), "pre-push-hook-plugin-")));
cpSync(LIVE_PLUGIN_ROOT, FROZEN_PLUGIN_ROOT, { recursive: true });
after(() => { rmSync(FROZEN_PLUGIN_ROOT, { recursive: true, force: true, maxRetries: 3 }); });
const PLUGIN_LIB_DIR = join(FROZEN_PLUGIN_ROOT, "lib");
// Proof that the copy, not the live tree, is what the install cases snapshot and spawn.
assert.ok(PLUGIN_LIB_DIR.startsWith(FROZEN_PLUGIN_ROOT), "PLUGIN_LIB_DIR must lie under the frozen plugin copy");
assert.notEqual(PLUGIN_LIB_DIR, join(LIVE_PLUGIN_ROOT, "lib"), "PLUGIN_LIB_DIR must not be the live lib dir");
assert.ok(existsSync(join(PLUGIN_LIB_DIR, "git-hook-runtime-snapshot.mjs")), "the frozen copy must carry the snapshot module");
assert.ok(existsSync(join(FROZEN_PLUGIN_ROOT, "scripts", "pre-push-hook-install.mjs")), "the frozen copy must carry the installer");
process.stderr.write(`# frozen plugin copy in use: ${basename(FROZEN_PLUGIN_ROOT)}\n`);
// The onboarding offer names the installer next to its own module (argv[0]), so the builder is taken from the copy:
// the offered installer is then the frozen one, and the case still asserts the same shape of the same code.
const { buildPrePushHookOfferAction } = await import(pathToFileURL(join(FROZEN_PLUGIN_ROOT, "scripts", "project-onboarding-v3.mjs")).href);
const ZERO40 = "0".repeat(40);

test("onboarding pre-push offer executes from a consumer repository with an absolute installer path", () => {
  const { dir } = freshRepo("consumer-offer");
  writeManifest(dir);
  const offer = buildPrePushHookOfferAction({ rootDir: dir });
  assert.equal(offer?.kind, "command");
  assert.equal(offer.cwd, dir);
  assert.equal(offer.executable, process.execPath);
  assert.equal(isAbsolute(offer.argv[0]), true);
  const installed = spawnSync(offer.executable, offer.argv, { cwd: offer.cwd, encoding: "utf8", timeout: 30000 });
  assert.equal(installed.status, 0, installed.stderr || installed.stdout);
  assert.equal(JSON.parse(installed.stdout).status, "installed");
});

/** The generated impl.mjs is self-contained (it must run standalone in a project that
 * never imported this installer), so its pure helpers (`parseRefUpdates`,
 * `checkEvidenceFreshness`) are exercised by writing the REAL rendered output to a temp
 * file and importing it directly -- never a second, hand-copied implementation of the
 * same logic that could silently drift from what actually gets installed. */
let implModulePromise;
function implModule() {
  if (!implModulePromise) {
    const dir = mkdtempSync(join(tmpdir(), "pre-push-hook-implmod-"));
    const file = join(dir, "impl.mjs");
    writeFileSync(file, renderImpl(PLUGIN_LIB_DIR));
    implModulePromise = import(`file://${file}`);
  }
  return implModulePromise;
}

function freshRepo(prefix) {
  const dir = realpathSync.native(mkdtempSync(join(realpathSync.native(tmpdir()), `pre-push-hook-${prefix}-`)));
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "goldfish@example.invalid");
  git("config", "user.name", "Goldfish");
  writeFileSync(join(dir, "README.md"), "fixture\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "init");
  const head = git("rev-parse", "HEAD").stdout.trim();
  const fixtureHome = join(dir, ".git", "fixture-home");
  const controller = createGovernanceScopeController({ hostStateRoot: join(fixtureHome, ".local", "state", "agent-pipeline", "activation") });
  const plan = controller.planDecision({ rootDir: dir, decision: "enroll", by: "Fixture Owner" });
  controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  return { dir, head, git, fixtureHome };
}

function writeManifest(dir, { mode = "blocking", approval = "required", security = null } = {}) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  let y = `schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: ${mode}\n    type: human\n    approval: ${approval}\n`;
  if (security) y += `  security:\n    mode: ${security}\n    type: automated\n`;
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), y);
}
function writeState(dir, obj) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline-state.json"), typeof obj === "string" ? obj : JSON.stringify(obj));
}
function writeEvidence(dir, relPath, obj) {
  const full = join(dir, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, typeof obj === "string" ? obj : JSON.stringify(obj));
}

/** Installs the real hook into `dir` and runs it against a crafted stdin, exactly as
 * git would invoke it (cwd = repo root, argv = remote name/url). */
function runInstalledHook(dir, stdin, { remote = "origin", url = "https://example.invalid/repo.git" } = {}) {
  const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(install.status, "installed", `precondition: install must succeed (${JSON.stringify(install)})`);
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8" });
  assert.equal(common.status, 0, common.stderr);
  const fixtureHome = join(common.stdout.trim(), "fixture-home");
  // The installed hook is an extensionless `#!/bin/sh` shim whose only job is `exec node <impl> "$@"`
  // (renderShim, pinned below). Native Windows cannot spawn that file directly (spawnSync status null,
  // observed on this clone: every case below was red before any PUSHSIG change), so there the SAME
  // installed impl.mjs runs through node: identical logic and the identical argv/stdin/cwd contract.
  // The POSIX path is unchanged.
  const [command, args] = process.platform === "win32"
    ? [process.execPath, [install.implPath, remote, url]]
    : [install.hookPath, [remote, url]];
  const result = spawnSync(command, args, { cwd: dir, input: stdin, encoding: "utf8", timeout: 15000,
    env: { ...process.env, HOME: fixtureHome, USERPROFILE: fixtureHome } });
  return { code: result.status, stderr: result.stderr ?? "", stdout: result.stdout ?? "" };
}

function readLog(dir) {
  const res = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8" });
  const commonDir = res.stdout.trim();
  const logPath = join(commonDir, "agent-pipeline", "pre-push-hook", "log.jsonl");
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

// ---- stdin parsing, including the delete case -----------------------------------------

test("parseRefUpdates: ordinary update line", async () => {
  const { parseRefUpdates } = await implModule();
  const [update] = parseRefUpdates("refs/heads/main abc123 refs/heads/main def456\n");
  assert.equal(update.localRef, "refs/heads/main");
  assert.equal(update.localSha, "abc123");
  assert.equal(update.remoteRef, "refs/heads/main");
  assert.equal(update.remoteSha, "def456");
  assert.equal(update.isDelete, false);
});

test("parseRefUpdates: delete case (local-sha all zeroes, 40-hex)", async () => {
  const { parseRefUpdates } = await implModule();
  const [update] = parseRefUpdates(`refs/heads/doomed ${ZERO40} refs/heads/doomed abc123\n`);
  assert.equal(update.isDelete, true);
});

test("parseRefUpdates: delete case (local-sha all zeroes, 64-hex/sha256 repo)", async () => {
  const { parseRefUpdates } = await implModule();
  const [update] = parseRefUpdates(`refs/heads/doomed ${"0".repeat(64)} refs/heads/doomed abc123\n`);
  assert.equal(update.isDelete, true);
});

test("parseRefUpdates: multiple lines, malformed lines ignored rather than fabricated", async () => {
  const { parseRefUpdates } = await implModule();
  const updates = parseRefUpdates("a b c d\nmalformed-line-with-too-few-fields\ne f g h\n");
  assert.equal(updates.length, 2);
  assert.equal(updates[0].localRef, "a");
  assert.equal(updates[1].localRef, "e");
});

test("parseRefUpdates: empty stdin yields no updates", async () => {
  const { parseRefUpdates } = await implModule();
  assert.deepEqual(parseRefUpdates(""), []);
});

// ---- checkEvidenceFreshness (pure) ------------------------------------------------------

test("checkEvidenceFreshness: missing file", async () => {
  const { checkEvidenceFreshness } = await implModule();
  const { dir } = freshRepo("evidence-missing");
  const failures = checkEvidenceFreshness(dir, "evidence/verify-latest.json", "deadbeef");
  assert.equal(failures.length, 1);
  assert.match(failures[0], /missing/);
});

test("checkEvidenceFreshness: corrupt JSON", async () => {
  const { checkEvidenceFreshness } = await implModule();
  const { dir } = freshRepo("evidence-corrupt");
  writeEvidence(dir, "evidence/verify-latest.json", "{not json");
  const failures = checkEvidenceFreshness(dir, "evidence/verify-latest.json", "deadbeef");
  assert.match(failures[0], /corrupted/);
});

test("checkEvidenceFreshness: stale commit binding", async () => {
  const { checkEvidenceFreshness } = await implModule();
  const { dir, head } = freshRepo("evidence-stale");
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: "not-the-head" });
  const failures = checkEvidenceFreshness(dir, "evidence/verify-latest.json", head);
  assert.ok(failures.some((f) => /stale/.test(f)));
});

test("checkEvidenceFreshness: fresh and exitCode 0 passes clean", async () => {
  const { checkEvidenceFreshness } = await implModule();
  const { dir, head } = freshRepo("evidence-fresh");
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  assert.deepEqual(checkEvidenceFreshness(dir, "evidence/verify-latest.json", head), []);
});

// ---- end-to-end: the installed hook, fail-closed branches -----------------------------

test("installed hook: no manifest at all -> allow (opt-in feature, not a 'cannot evaluate' case)", () => {
  const { dir, head } = freshRepo("e2e-no-manifest");
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 0, stderr);
  const log = readLog(dir);
  assert.equal(log.at(-1).verdict, "allowed");
});

test("installed hook: push gate mode off -> allow", () => {
  const { dir, head } = freshRepo("e2e-mode-off");
  writeManifest(dir, { mode: "off" });
  const { code } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 0);
});

test("installed hook: manifest present but unparseable -> BLOCK (fail-closed, diverges from guard-push.mjs's WARN)", () => {
  const { dir, head } = freshRepo("e2e-bad-manifest");
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), "not: [valid: yaml: at all");
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 1);
  assert.match(stderr, /could not be read/);
  const log = readLog(dir);
  assert.equal(log.at(-1).verdict, "blocked");
});

test("installed hook: verify evidence missing -> BLOCK", () => {
  const { dir, head } = freshRepo("e2e-verify-missing");
  writeManifest(dir, { approval: "standing-approved" });
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 1);
  assert.match(stderr, /verify-latest\.json missing/);
  // NVA-PREPUSHVISIBLE-1: the real, actually-printed refusal (not just the generated
  // source) must not teach the bypass flag, and must mark any override human-operator-only.
  assert.doesNotMatch(stderr, /--no-verify/);
  assert.match(stderr, /HUMAN OPERATOR ONLY/);
  assert.match(stderr, /agent MUST NOT/);
});

test("installed hook: push approval state missing (approval required, not standing-approved) -> BLOCK", () => {
  const { dir, head } = freshRepo("e2e-approval-missing");
  writeManifest(dir, { approval: "required" });
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 1);
  assert.match(stderr, /push approval state .* is missing or unreadable/);
});

test("installed hook: repository root unresolvable (invoked outside any git repo) -> BLOCK", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-push-hook-e2e-no-repo-"));
  // No `git init` here at all -- deliberately not a repository, so `git rev-parse
  // --show-toplevel` fails and the hook must fail closed rather than guess a root.
  const implContent = renderImpl(PLUGIN_LIB_DIR);
  const implFile = join(dir, "impl.mjs");
  writeFileSync(implFile, implContent);
  const result = spawnSync(process.execPath, [implFile], { cwd: dir, input: "a b c d\n", encoding: "utf8", timeout: 15000 });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /root\/common-dir could not be resolved/);
});

// ---- end-to-end: a satisfied gate allows the push --------------------------------------

test("installed hook: fresh verify evidence + standing-approved -> ALLOW, record written", () => {
  const { dir, head } = freshRepo("e2e-satisfied");
  writeManifest(dir, { approval: "standing-approved" });
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 0, stderr);
  const log = readLog(dir);
  assert.equal(log.at(-1).verdict, "allowed");
  assert.equal(log.at(-1).commit, head);
});

test("installed hook: linked worktree reads fresh canonical evidence", () => {
  const { dir, head, git } = freshRepo("e2e-linked-evidence");
  const linked = `${dir}-linked`;
  const added = git("worktree", "add", "--detach", linked, head);
  assert.equal(added.status, 0, added.stderr);
  writeManifest(linked, { approval: "standing-approved" });
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  const { code, stderr } = runInstalledHook(linked, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 0, stderr);
});

// ---- PUSHSIG-S3: the hook enforces the feature-checkpoint signature -------------------------
// Design: specs/sprint-alfred-epic/design/feature-branch-push-signature-design.md (3.5, section 5,
// HK1..HK7). Every approval below is a REAL ephemeral Ed25519 signature over the exact chain
// approve-push writes (subject -> action -> intent -> detached proof), verified by the real
// `authorizeRecordedPush` inside the installed hook -- never a hand-set flag. The hook is a plain
// node process driven through git's pre-push contract (stdin ref updates, argv remote), so these
// cases prove behaviour independent of the agent runner (Claude, Codex or Antigravity) hosting the
// push; they use only git, node and path joins, so they hold on any OS where the suite runs.

const CHECKPOINT_REF = "refs/heads/feat/checkpoint";
const THREAT_MODEL_PATH = "project/push-threat-model.md";
const THREAT_MODEL_BODY = "# push threat model\n";
const POLICY_PATH = "project/critical-human-proof.json";
const STATE_PATH = ".claude/pipeline-state.json";
const PLAN_SHA = "c".repeat(64);
const SPEC_SHA = "d".repeat(64);
const sha256Hex = (text) => createHash("sha256").update(text).digest("hex");

const canonical = (value) => Array.isArray(value)
  ? `[${value.map(canonical).join(",")}]`
  : value !== null && typeof value === "object"
    ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`
    : JSON.stringify(value);

function operatorKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { publicPem, privateKey, publicKeySha256: sha256Hex(publicPem) };
}

/** The record approve-push writes: signed subject -> action -> intent -> detached proof. */
function approvalRecord({
  key, candidate, threatModel, remote = "origin", destination = CHECKPOINT_REF,
  expiresAt = new Date(Date.now() + 3_600_000).toISOString(), signWith = key.privateKey, extraSubject = {},
}) {
  const action = {
    kind: "push",
    subjectSha256: criticalActionSubjectSha256({
      kind: "push", candidate, subject: { sourceCommit: candidate.commit, remote, destination, threatModel, ...extraSubject },
    }),
    expiresAt,
  };
  const intent = createPoApprovalIntent({
    kind: "critical-action", featureId: "demo-feature", planSha256: PLAN_SHA, specSha256: SPEC_SHA, candidate,
    policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
  });
  const proof = {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: intent.sha256,
    keyReference: "po-key-1",
    publicKey: key.publicPem,
    signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), signWith).toString("base64"),
  };
  const proofSha256 = sha256Hex(canonical(proof));
  return {
    approvedBy: "Human", approvedAt: new Date().toISOString(), forCommit: candidate.commit,
    criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof },
    remote, destination, threatModel,
  };
}

/**
 * A feature-branch repository whose HEAD is an exact configured checkpoint (policy namespace,
 * one Checkpoint-Intent trailer) with a TRACKED, committed state file, a threat model and a proof
 * policy anchored to a fresh operator key. `recordApproval` then rewrites the tracked state file
 * exactly as approve-push does after signing, which leaves ` M <state path>` as the only dirt.
 */
function checkpointRepo(prefix, { approval = "required", policy = "anchored", userYaml = null } = {}) {
  const { dir, git } = freshRepo(prefix);
  const key = operatorKey();
  git("checkout", "-q", "-b", "feat/checkpoint");
  writeManifest(dir, { approval });
  const manifestPath = join(dir, ".claude", "pipeline.yaml");
  appendFileSync(manifestPath, "pushDestinationPolicy:\n  schema: pipeline.push-destination-policy.v1\n  checkpointNamespace: refs/heads/feat/\n");
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(dir, THREAT_MODEL_PATH), THREAT_MODEL_BODY);
  writeFileSync(join(dir, POLICY_PATH), policy === "garbage"
    ? "{ this is not json"
    : `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push", "deploy", "publication"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }],
    }, null, 2)}\n`);
  writeState(dir, { schema: "pipeline.state.v0" });
  const tracked = [".claude/pipeline.yaml", THREAT_MODEL_PATH, POLICY_PATH, STATE_PATH];
  if (userYaml !== null) {
    writeFileSync(join(dir, "pipeline.user.yaml"), userYaml);
    tracked.push("pipeline.user.yaml");
  }
  git("add", ...tracked);
  git("commit", "-q", "--amend", "-m", "checkpoint\n\nCheckpoint-Intent: remote backup");
  const commit = git("rev-parse", "HEAD").stdout.trim();
  const tree = git("rev-parse", "HEAD^{tree}").stdout.trim();
  assert.equal(git("status", "--porcelain").stdout, "", "precondition: the checkpoint fixture starts clean");
  return { dir, git, key, commit, tree, stdin: (ref = CHECKPOINT_REF) => `${ref} ${commit} ${ref} ${ZERO40}\n` };
}

function recordApproval(repo, overrides = {}) {
  const record = approvalRecord({
    key: repo.key,
    candidate: { commit: repo.commit, tree: repo.tree },
    threatModel: { path: THREAT_MODEL_PATH, sha256: sha256Hex(THREAT_MODEL_BODY) },
    ...overrides,
  });
  writeState(repo.dir, {
    schema: "pipeline.state.v0",
    activeFeature: { id: "demo-feature" },
    planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
    pushApproval: { lastApproved: record },
    criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "push", consumedAt: new Date().toISOString() }],
  });
  return record;
}

const SIGNATURE_REQUIRED = /signature mode requires a current approval bound to this exact commit, remote and destination/;

test("HK1 installed hook, signature mode: a clean exact checkpoint with NO recorded approval is blocked", () => {
  const repo = checkpointRepo("hk1-no-approval");
  const { code, stderr } = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(code, 1, stderr);
  assert.match(stderr, SIGNATURE_REQUIRED);
  assert.match(stderr, /CHECKPOINT-APPROVAL-STALE/);
  assert.doesNotMatch(stderr, /verify-latest|security-latest/, "the checkpoint lane demands no publication evidence");
  const last = readLog(repo.dir).at(-1);
  assert.equal(last.verdict, "blocked");
  assert.equal(last.remoteRef, CHECKPOINT_REF);
  assert.equal(existsSync(join(repo.dir, "evidence")), false);
});

test("HK2 installed hook: a stale approval (another commit), an expired one and one bound to another destination are blocked", () => {
  const repo = checkpointRepo("hk2-stale");
  recordApproval(repo, { candidate: { commit: "e".repeat(40), tree: repo.tree } });
  const stale = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(stale.code, 1, stale.stderr);
  assert.match(stale.stderr, SIGNATURE_REQUIRED);
  assert.match(stale.stderr, /CHECKPOINT-APPROVAL-STALE/);

  recordApproval(repo, { expiresAt: new Date(Date.now() - 60_000).toISOString() });
  const expired = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(expired.code, 1, expired.stderr);
  assert.match(expired.stderr, /PUSH-PROOF-EXPIRED/);

  recordApproval(repo, { destination: "refs/heads/feat/another" });
  const rebound = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(rebound.code, 1, rebound.stderr);
  assert.match(rebound.stderr, /CHECKPOINT-APPROVAL-BINDING/);
  assert.equal(readLog(repo.dir).at(-1).verdict, "blocked");
});

test("HK3 installed hook: a valid commit-bound approval admits the checkpoint with no Verify evidence, tolerating exactly the approval record as dirt", () => {
  const repo = checkpointRepo("hk3-valid");
  recordApproval(repo);
  assert.equal(repo.git("status", "--porcelain").stdout, ` M ${STATE_PATH}\n`, "precondition: the rewritten state record is the only dirt");
  const { code, stderr } = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(code, 0, stderr);
  const last = readLog(repo.dir).at(-1);
  assert.equal(last.verdict, "allowed");
  assert.equal(last.commit, repo.commit);
  assert.equal(last.remoteRef, CHECKPOINT_REF);
  assert.equal(existsSync(join(repo.dir, "evidence")), false, "no Verify/security evidence exists and none was needed");
});

test("HK3b installed hook: a valid approval does not excuse any other dirt (untracked file, staged state record)", () => {
  const repo = checkpointRepo("hk3b-dirt");
  recordApproval(repo);
  writeFileSync(join(repo.dir, "stray.txt"), "stray\n");
  const untracked = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(untracked.code, 1, untracked.stderr);
  assert.match(untracked.stderr, /checkpoint working tree is not clean/);
  rmSync(join(repo.dir, "stray.txt"));
  repo.git("add", STATE_PATH);
  const staged = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(staged.code, 1, staged.stderr);
  assert.match(staged.stderr, /checkpoint working tree is not clean/);
});

test("HK4 installed hook: chat mode keeps today's behaviour (no approval needed) and never tolerates the approval record as dirt", () => {
  const repo = checkpointRepo("hk4-chat", { userYaml: "gates:\n  push_approval: chat\n" });
  const admitted = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(admitted.code, 0, admitted.stderr);
  assert.equal(readLog(repo.dir).at(-1).verdict, "allowed");
  recordApproval(repo);
  const dirty = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(dirty.code, 1, dirty.stderr);
  assert.match(dirty.stderr, /checkpoint working tree is not clean/);
});

test("HK5 fail closed: a malformed proof policy blocks, and so does an import fault of the approval module", () => {
  const broken = checkpointRepo("hk5-policy", { policy: "garbage" });
  recordApproval(broken);
  const unreadable = runInstalledHook(broken.dir, broken.stdin());
  assert.equal(unreadable.code, 1, unreadable.stderr);
  assert.match(unreadable.stderr, SIGNATURE_REQUIRED);
  assert.match(unreadable.stderr, /CRITICAL-PROOF-POLICY-UNREADABLE/);

  const repo = checkpointRepo("hk5-import");
  recordApproval(repo);
  const modules = [...renderImpl(PLUGIN_LIB_DIR).matchAll(/join\(PLUGIN_LIB_DIR, "([a-z0-9-]+\.mjs)"\)/g)].map((m) => m[1]);
  assert.ok(modules.includes("checkpoint-push-approval.mjs"), "the generated hook must import the shared approval module");
  // A plugin lib made only of re-export shims, so the ONE module under test can be removed or
  // broken while every other import resolves to the real file.
  const runWithLib = (variant) => {
    const lib = mkdtempSync(join(tmpdir(), `pre-push-hook-hk5-${variant}-`));
    for (const name of modules) {
      const isApproval = name === "checkpoint-push-approval.mjs";
      if (isApproval && variant === "missing") continue;
      writeFileSync(join(lib, name), isApproval && variant === "throws"
        ? 'throw new Error("fixture import fault");\n'
        : `export * from ${JSON.stringify(pathToFileURL(join(PLUGIN_LIB_DIR, name)).href)};\n`);
    }
    const implFile = join(lib, "hook-under-test.mjs");
    writeFileSync(implFile, renderImpl(lib));
    const result = spawnSync(process.execPath, [implFile, "origin", "https://example.invalid/repo.git"], {
      cwd: repo.dir, input: repo.stdin(), encoding: "utf8", timeout: 30000,
    });
    return { code: result.status, stderr: result.stderr ?? "" };
  };
  const control = runWithLib("complete");
  assert.equal(control.code, 0, `control (every module present) must admit the approved checkpoint: ${control.stderr}`);
  for (const variant of ["missing", "throws"]) {
    const faulted = runWithLib(variant);
    assert.equal(faulted.code, 1, `${variant}: ${faulted.stderr}`);
    assert.match(faulted.stderr, /faulted unexpectedly/);
  }
  assert.equal(readLog(repo.dir).at(-1).verdict, "blocked");
});

test("HK6 installed hook: a push to another remote name, or addressed by URL, is not admitted by an approval for 'origin' and never echoes the URL", () => {
  const repo = checkpointRepo("hk6-remote");
  recordApproval(repo);
  // The approval binds the remote NAME given to approve-push; the hook sees git's argv remote.
  const other = runInstalledHook(repo.dir, repo.stdin(), { remote: "upstream" });
  assert.equal(other.code, 1, other.stderr);
  assert.match(other.stderr, SIGNATURE_REQUIRED);
  assert.match(other.stderr, /CHECKPOINT-APPROVAL-BINDING/);
  // A URL is not a safe remote name for the checkpoint classification, so it never reaches the
  // checkpoint lane at all and fails closed on the stricter protected lane (design 3.5: "a URL
  // push fails closed"). Whichever lane refuses it, it is refused and the URL is not echoed.
  const url = "https://example.invalid/secret-repo.git";
  const byUrl = runInstalledHook(repo.dir, repo.stdin(), { remote: url, url });
  assert.equal(byUrl.code, 1, byUrl.stderr);
  assert.doesNotMatch(byUrl.stderr, /example\.invalid|secret-repo/, "a remote may carry credentials and must not reach a transcript (SEC-01)");
  const log = readLog(repo.dir);
  assert.equal(log.at(-1).verdict, "blocked");
  assert.doesNotMatch(JSON.stringify(log), /example\.invalid|secret-repo/);
});

test("HK7 the snapshot digest tracks the approval module and the installer, so an existing install reports updateRequired", () => {
  const imported = new Set([...renderImpl(PLUGIN_LIB_DIR).matchAll(/join\(PLUGIN_LIB_DIR, "([a-z0-9-]+\.mjs)"\)/g)].map((m) => m[1]));
  for (const name of ["checkpoint-push-approval.mjs", "critical-human-proof-policy.mjs"]) {
    assert.ok(imported.has(name), `the generated hook must import ${name}`);
  }
  const inventory = JSON.parse(inspectGitHookSourceSnapshot({ pluginLibDir: PLUGIN_LIB_DIR }).manifestBytes).inventory.map((row) => row.path);
  for (const name of imported) assert.ok(inventory.includes(`lib/${name}`), `lib/${name} must be part of the runtime snapshot digest`);
  assert.ok(inventory.includes("scripts/pre-push-hook-install.mjs"), "the installer (which renders the hook) is part of the digest");

  // An install taken from a plugin library that predates the approval module is stale against
  // one that carries it: the installer reports updateRequired rather than "current".
  const fixturePluginLib = (label, withApprovalModule) => {
    const root = mkdtempSync(join(tmpdir(), `pre-push-hk7-${label}-`));
    const lib = join(root, "lib");
    mkdirSync(lib);
    writeFileSync(join(root, "protected-baseline.json"), readFileSync(join(PLUGIN_LIB_DIR, "..", "protected-baseline.json")));
    writeFileSync(join(lib, "governance-scope.mjs"), "export const fixture = true;\n");
    if (withApprovalModule) writeFileSync(join(lib, "checkpoint-push-approval.mjs"), readFileSync(join(PLUGIN_LIB_DIR, "checkpoint-push-approval.mjs")));
    return lib;
  };
  const before = fixturePluginLib("before", false);
  const after = fixturePluginLib("after", true);
  const { dir } = freshRepo("hk7");
  assert.equal(applyInstall({ rootDir: dir, pluginLibDir: before }).status, "installed");
  const unchanged = planInstall({ rootDir: dir, pluginLibDir: before });
  assert.equal(unchanged.updateRequired, false);
  const stale = planInstall({ rootDir: dir, pluginLibDir: after });
  assert.equal(stale.status, "ready-to-upgrade");
  assert.equal(stale.current, false);
  assert.equal(stale.updateRequired, true);
});

// ---- N27a / D206: a tag on an already published commit passes the generated hook; every other tag stays gated -------
// Trust assumption pinned here: a commit reachable from a LOCAL remote-tracking ref of the SAME remote name counts as published.
function tagPushRepo(prefix) {
  const repo = freshRepo(prefix);
  writeManifest(repo.dir, { approval: "required" });
  repo.git("remote", "add", "origin", "https://example.invalid/fixture.git");
  repo.git("update-ref", "refs/remotes/origin/main", repo.head);
  writeFileSync(join(repo.dir, "later.txt"), "unpublished\n");
  repo.git("add", "later.txt");
  repo.git("commit", "-q", "-m", "unpublished");
  repo.unpublished = repo.git("rev-parse", "HEAD").stdout.trim();
  repo.stdin = (ref, sha) => `${ref} ${sha} ${ref} ${ZERO40}\n`;
  return repo;
}

test("N27a installed hook: a rollback tag on a commit already on the same remote passes with no Verify evidence and no approval, and the log says why", () => {
  const repo = tagPushRepo("n27-rollback");
  const ref = "refs/tags/rollback/2026-10-30-block1";
  const result = runInstalledHook(repo.dir, repo.stdin(ref, repo.head));
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /verify-latest|approval/);
  const last = readLog(repo.dir).at(-1);
  assert.equal(last.verdict, "allowed");
  assert.match(String(last.note), /published/);
});

test("N27a installed hook: an annotated tag object is peeled to the commit it targets", () => {
  const repo = tagPushRepo("n27-annotated");
  repo.git("tag", "-a", "-m", "annotated rollback", "rollback/2026-10-30-annotated", repo.head);
  const tagObject = repo.git("rev-parse", "rollback/2026-10-30-annotated").stdout.trim();
  assert.notEqual(tagObject, repo.head, "fixture: the tag object differs from the commit");
  const result = runInstalledHook(repo.dir, repo.stdin("refs/tags/rollback/2026-10-30-annotated", tagObject));
  assert.equal(result.code, 0, result.stderr);
});

test("N27a installed hook: every other tag push stays gated exactly as before", () => {
  const repo = tagPushRepo("n27-gated");
  const gated = [
    ["a rollback tag on an unpublished commit", "refs/tags/rollback/2026-10-30-unpublished", repo.unpublished],
    ["a release tag on a published commit", "refs/tags/v1.2.3", repo.head],
    ["a beta release tag on a published commit", "refs/tags/v1.2.3-beta.1", repo.head],
    ["a release tag on an unpublished commit", "refs/tags/v2.0.0", repo.unpublished],
    ["a branch push of a published commit", "refs/heads/feature-published", repo.head],
  ];
  for (const [label, ref, sha] of gated) {
    const result = runInstalledHook(repo.dir, repo.stdin(ref, sha));
    assert.equal(result.code, 1, `${label}: ${result.stderr}`);
    assert.match(result.stderr, /verify-latest\.json missing/, label);
    assert.equal(readLog(repo.dir).at(-1).verdict, "blocked", label);
  }
});

test("N27a installed hook: publication on another remote, or a remote addressed by URL, never counts", () => {
  const repo = tagPushRepo("n27-remote");
  repo.git("update-ref", "refs/remotes/other/main", repo.unpublished);
  const other = runInstalledHook(repo.dir, repo.stdin("refs/tags/rollback/2026-10-30-other", repo.unpublished));
  assert.equal(other.code, 1, other.stderr);
  const url = "https://example.invalid/fixture.git";
  const byUrl = runInstalledHook(repo.dir, repo.stdin("refs/tags/rollback/2026-10-30-url", repo.head), { remote: url, url });
  assert.equal(byUrl.code, 1, byUrl.stderr);
  assert.doesNotMatch(byUrl.stderr, /example\.invalid/, "a remote may carry credentials and must not reach a transcript (SEC-01)");
});

test("N27a the generated hook imports the shared published-tag predicate from the plugin library and the runtime snapshot carries it", () => {
  const imported = new Set([...renderImpl(PLUGIN_LIB_DIR).matchAll(/join\(PLUGIN_LIB_DIR, "([a-z0-9-]+\.mjs)"\)/g)].map((m) => m[1]));
  assert.ok(imported.has("published-tag-push.mjs"), "the generated hook must import the shared predicate guard-push also uses");
  const inventory = JSON.parse(inspectGitHookSourceSnapshot({ pluginLibDir: PLUGIN_LIB_DIR }).manifestBytes).inventory.map((row) => row.path);
  assert.ok(inventory.includes("lib/published-tag-push.mjs"), "lib/published-tag-push.mjs must be part of the runtime snapshot digest");
});

test("N27a an existing install made before the predicate is refreshed with the new bytes (impl and runtime snapshot)", () => {
  const { dir } = freshRepo("n27-refresh");
  assert.equal(applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "installed");
  const markerPath = join(dir, ".git", "agent-pipeline", "pre-push-hook", "install-marker.json");
  const marker = JSON.parse(readFileSync(markerPath, "utf8"));
  const installed = readFileSync(marker.implPath, "utf8");
  assert.match(installed, /published-tag-push\.mjs/, "a fresh install carries the predicate import");
  const prior = installed.split("\n").filter((line) => !line.includes("published-tag-push.mjs")).join("\n");
  assert.doesNotMatch(prior, /published-tag-push/);
  writeFileSync(marker.implPath, prior);
  marker.implSha256 = createHash("sha256").update(prior, "utf8").digest("hex");
  writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`);
  const plan = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(plan.status, "ready-to-upgrade");
  assert.equal(applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR }).status, "installed");
  const refreshed = readFileSync(marker.implPath, "utf8");
  assert.match(refreshed, /published-tag-push\.mjs/);
  const libDir = /const PLUGIN_LIB_DIR = ("[^"]+");/u.exec(refreshed);
  assert.ok(libDir, "the refreshed hook names its plugin library directory");
  assert.ok(existsSync(join(JSON.parse(libDir[1]), "published-tag-push.mjs")), "the runtime snapshot it names carries the predicate module");
});

// The pre-PUSHSIG case, now the chat/standing variant: a repository whose push gate is
// `standing-approved` keeps admitting an exact checkpoint with no approval (design section 2).
test("installed hook: exact configured feature checkpoint bypasses publication evidence and records the audit (standing-approved variant)", () => {
  const { dir, git } = freshRepo("e2e-checkpoint");
  git("checkout", "-q", "-b", "feat/checkpoint");
  writeManifest(dir, { approval: "standing-approved" });
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), `${readFileSync(join(dir, ".claude", "pipeline.yaml"), "utf8")}pushDestinationPolicy:\n  schema: pipeline.push-destination-policy.v1\n  checkpointNamespace: refs/heads/feat/\n`);
  git("add", ".claude/pipeline.yaml");
  git("commit", "-q", "--amend", "-m", "checkpoint\n\nCheckpoint-Intent: remote backup");
  const head = git("rev-parse", "HEAD").stdout.trim();
  const { code, stderr } = runInstalledHook(dir, `refs/heads/feat/checkpoint ${head} refs/heads/feat/checkpoint ${ZERO40}\n`);
  assert.equal(code, 0, stderr);
  assert.equal(readLog(dir).at(-1).verdict, "allowed");
  assert.equal(readLog(dir).at(-1).remoteRef, "refs/heads/feat/checkpoint");
});

test("installed hook: fresh verify evidence + recorded approval (general mode) -> ALLOW", () => {
  const { dir, head } = freshRepo("e2e-approved");
  writeManifest(dir, { approval: "required" });
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  writeState(dir, { schema: "pipeline.state.v0", pushApproval: { lastApproved: { forCommit: head, destination: "refs/heads/main" } } });
  const { code, stderr } = runInstalledHook(dir, `refs/heads/main ${head} refs/heads/main ${ZERO40}\n`);
  assert.equal(code, 0, stderr);
});

// C69-I7 (ADR-0077 D2/D4): the generated hook reads the approval recorded for the push's OWN remote and destination.
test("C69-I7-1 installed hook: with approvals for destination A then B in the private store, a push to A is not blocked on approval; a push to a third destination still is", () => {
  const { dir, head } = freshRepo("i7-two-destinations");
  writeManifest(dir, { approval: "required" });
  writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: head });
  writeState(dir, { schema: "pipeline.state.v0" });
  const at = Date.now();
  const store = (destination, offsetMs) => {
    const written = writeCriticalApproval({
      gitCommonDir: join(dir, ".git"), kind: "push",
      approval: { approvedBy: "Human", approvedAt: new Date(at + offsetMs).toISOString(), forCommit: head, remote: "origin", destination },
    });
    assert.equal(written.ok, true, JSON.stringify(written));
  };
  store("refs/heads/feat/a", 0);
  store("refs/heads/feat/b", 1000);
  const toA = runInstalledHook(dir, `refs/heads/feat/a ${head} refs/heads/feat/a ${ZERO40}\n`);
  assert.equal(toA.code, 0, toA.stderr);
  assert.doesNotMatch(toA.stderr, /different destination ref/);
  const toB = runInstalledHook(dir, `refs/heads/feat/b ${head} refs/heads/feat/b ${ZERO40}\n`);
  assert.equal(toB.code, 0, toB.stderr);
  const toC = runInstalledHook(dir, `refs/heads/feat/c ${head} refs/heads/feat/c ${ZERO40}\n`);
  assert.equal(toC.code, 1, toC.stderr);
  assert.match(toC.stderr, /different destination ref/);
  const toOtherRemote = runInstalledHook(dir, `refs/heads/feat/a ${head} refs/heads/feat/a ${ZERO40}\n`, { remote: "backup" });
  assert.equal(toOtherRemote.code, 1, toOtherRemote.stderr);
});

// C70 X (T1 S2; AC-264): the generated hook admits the close's own delivery commit H under ONE approval signed over the accepted candidate A (subject v2: acceptance + followUp), through the SAME
// authorizeRecordedPush the push guard calls, and falls back to the exact-commit refusal (naming the typed code of the follow-up predicate) for everything else.
function mergedHookRepo(prefix, { closePaths = { "specs/demo-feature/evidence/close.json": "{}\n" } } = {}) {
  const { dir, git } = freshRepo(prefix);
  const key = operatorKey();
  const threatModel = { path: THREAT_MODEL_PATH, sha256: sha256Hex(THREAT_MODEL_BODY) };
  const put = (path, text) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); };
  writeManifest(dir, { approval: "required" });
  put(THREAT_MODEL_PATH, THREAT_MODEL_BODY);
  put(POLICY_PATH, `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push", "deploy", "publication"], waivedKinds: [], trustAnchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] }, null, 2)}\n`);
  put("specs/demo-feature/spec.md", "spec\n");
  put("specs/demo-feature/evidence/seed.json", "{}\n");
  put("src/app.mjs", "export const a = 1;\n");
  git("add", "--", "project", "specs", "src");
  git("commit", "-q", "-m", "candidate");
  const accepted = { commit: git("rev-parse", "HEAD").stdout.trim(), tree: git("rev-parse", "HEAD^{tree}").stdout.trim() };
  const advance = (paths, message = "close") => {
    for (const [path, text] of Object.entries(paths)) put(path, text);
    git("add", "--", "specs", "src");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD").stdout.trim();
  };
  const tip = advance(closePaths);
  const followUp = { rule: "close-own-paths.v1", featureId: "demo-feature", maxCommits: 3 };
  const acceptance = { featureId: "demo-feature", openChecks: ["manual check"], startedNote: "started", criticDisposition: null, criteria: { specSha256: SPEC_SHA, ids: ["AC-264"] }, start: { path: "README.md", sha256: PLAN_SHA } };
  const record = { ...approvalRecord({ key, candidate: accepted, threatModel, destination: "refs/heads/feat/a", expiresAt: new Date(Date.now() + 10 * 3_600_000).toISOString(), extraSubject: { acceptance, followUp } }), acceptance, followUp, deliveryTip: tip };
  writeState(dir, { schema: "pipeline.state.v0", activeFeature: { id: "demo-feature" }, planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } } });
  const written = writeCriticalApproval({ gitCommonDir: join(dir, ".git"), kind: "push", approval: record });
  assert.equal(written.ok, true, JSON.stringify(written));
  const final = (oid) => writeEvidence(dir, ".git/agent-pipeline/publication-close/L1/evidence/final-verification.json", { schema: "pipeline.close-final-verification.v1", candidateOid: oid, candidateTree: accepted.tree, verifyStatus: "green", verifySha256: "1".repeat(64), securityStatus: "green", securitySha256: "2".repeat(64) });
  final(tip);
  const verified = (oid) => writeEvidence(dir, "evidence/verify-latest.json", { exitCode: 0, commit: oid });
  verified(tip);
  return { dir, git, accepted, tip, advance, final, verified, stdin: (sha = tip, remoteSha = ZERO40) => `refs/heads/feat/a ${sha} refs/heads/feat/a ${remoteSha}\n` };
}

test("C70-X-HK1 installed hook: the delivery commit under a merged approval over the accepted candidate is admitted", () => {
  const repo = mergedHookRepo("x-merged");
  const result = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(result.code, 0, result.stderr);
  assert.equal(readLog(repo.dir).at(-1).verdict, "allowed");
  const published = runInstalledHook(repo.dir, repo.stdin(repo.tip, repo.tip));
  assert.equal(published.code, 1, "a remote that already holds the delivery commit is a second push");
  assert.match(published.stderr, /ACCEPTED-FOLLOWUP-REMOTE-NOT-ANCESTOR/);
});

test("C70-X-HK2 installed hook: a commit outside the close's own paths falls back to the exact-commit refusal and names the typed code", () => {
  const repo = mergedHookRepo("x-merged-source", { closePaths: { "src/app.mjs": "export const a = 2;\n" } });
  const result = runInstalledHook(repo.dir, repo.stdin());
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /push approval missing or stale: expected state\.pushApproval\.lastApproved\.forCommit=[0-9a-f]{40}, found "[0-9a-f]{40}"; ACCEPTED-FOLLOWUP-PATH-NOT-CLOSE-OWN: .*\(the exact-commit rule applies: this commit needs its own approval\)\./);
  const plain = freshRepo("x-exact");
  writeManifest(plain.dir, { approval: "required" });
  writeEvidence(plain.dir, "evidence/verify-latest.json", { exitCode: 0, commit: plain.head });
  writeState(plain.dir, { schema: "pipeline.state.v0", pushApproval: { lastApproved: { forCommit: "e".repeat(40), destination: "refs/heads/main" } } });
  const exact = runInstalledHook(plain.dir, `refs/heads/main ${plain.head} refs/heads/main ${ZERO40}\n`);
  assert.equal(exact.code, 1);
  assert.match(exact.stderr, /found "e{40}"\./, "any other approval keeps today's refusal byte for byte");
});

test("C70-X-HK3 installed hook: the hook version is bumped so an installed version-1 hook is refreshed", () => {
  const repo = mergedHookRepo("x-version");
  const installed = applyInstall({ rootDir: repo.dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(installed.status, "installed");
  const marker = JSON.parse(readFileSync(installed.markerPath, "utf8"));
  assert.equal(marker.installerVersion, "2");
  assert.match(readFileSync(installed.implPath, "utf8"), /installer v2\)/);
});

// ---- delete case: fail-closed and recorded ---------------------------------------------

test("installed hook: ref deletion is blocked without evidence evaluation, and recorded", () => {
  const { dir, head } = freshRepo("e2e-delete");
  writeManifest(dir, { approval: "required" }); // no evidence written at all -- would BLOCK a normal push
  const { code } = runInstalledHook(dir, `refs/heads/doomed ${ZERO40} refs/heads/doomed ${head}\n`);
  assert.equal(code, 1);
  const log = readLog(dir);
  assert.equal(log.at(-1).verdict, "blocked");
  assert.match(log.at(-1).note, /deletion/);
});

// ---- install/removal safety -------------------------------------------------------------

test("applyInstall: refuses to overwrite a pre-existing foreign hook", () => {
  const { dir } = freshRepo("install-foreign");
  const res = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-path", "hooks/pre-push"], { cwd: dir, encoding: "utf8" });
  const hookPath = res.stdout.trim();
  mkdirSync(join(hookPath, ".."), { recursive: true });
  writeFileSync(hookPath, "#!/bin/sh\necho a human already had this\n");
  chmodSync(hookPath, 0o755);
  const before = readFileSync(hookPath, "utf8");
  const result = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(result.status, "refused-foreign-hook");
  assert.equal(readFileSync(hookPath, "utf8"), before, "foreign hook content must be untouched");
});

test("applyInstall then applyRemoval: removes exactly what was installed", () => {
  const { dir } = freshRepo("install-remove-roundtrip");
  const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(install.status, "installed");
  assert.ok(existsSync(install.hookPath));
  assert.ok(existsSync(install.implPath));
  const removal = applyRemoval({ rootDir: dir });
  assert.equal(removal.status, "removed");
  assert.equal(existsSync(install.hookPath), false);
  assert.equal(existsSync(install.implPath), false);
});

test("applyRemoval: refuses when the installed hook was modified after install", () => {
  const { dir } = freshRepo("remove-modified");
  const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(install.status, "installed");
  writeFileSync(install.hookPath, "#!/bin/sh\necho tampered\n");
  const plan = planRemoval({ rootDir: dir });
  assert.equal(plan.status, "refused-modified-hook");
  const removal = applyRemoval({ rootDir: dir });
  assert.equal(removal.status, "refused-modified-hook");
  assert.ok(existsSync(install.hookPath), "tampered hook must not be silently deleted");
});

test("applyRemoval: nothing-to-remove when never installed", () => {
  const { dir } = freshRepo("remove-nothing");
  const removal = applyRemoval({ rootDir: dir });
  assert.equal(removal.status, "nothing-to-remove");
});

test("planInstall then applyInstall: reinstalling over our OWN prior install upgrades cleanly", () => {
  const { dir } = freshRepo("reinstall-own");
  const first = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(first.status, "installed");
  const plan = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(plan.status, "ready-to-upgrade");
  assert.equal(plan.current, true);
  assert.equal(plan.updateRequired, false);
  const second = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(second.status, "installed");
});

test("planInstall: an intact pipeline hook bound to an older plugin library is stale and applyInstall upgrades it", () => {
  const { dir } = freshRepo("stale-plugin-library");
  const fixturePluginLib = (label) => {
    const root = mkdtempSync(join(tmpdir(), `pre-push-plugin-${label}-`));
    const lib = join(root, "lib");
    mkdirSync(lib);
    writeFileSync(join(root, "protected-baseline.json"), readFileSync(join(PLUGIN_LIB_DIR, "..", "protected-baseline.json")));
    writeFileSync(join(lib, "governance-scope.mjs"), `export const fixture = ${JSON.stringify(label)};\n`);
    return lib;
  };
  const oldLib = fixturePluginLib("old");
  const currentLib = fixturePluginLib("current");
  const first = applyInstall({ rootDir: dir, pluginLibDir: oldLib });
  assert.equal(first.status, "installed");

  const stale = planInstall({ rootDir: dir, pluginLibDir: currentLib });
  assert.equal(stale.status, "ready-to-upgrade");
  assert.equal(stale.current, false);
  assert.equal(stale.updateRequired, true);

  const update = applyInstall({ rootDir: dir, pluginLibDir: currentLib });
  assert.equal(update.status, "installed");
  const current = planInstall({ rootDir: dir, pluginLibDir: currentLib });
  assert.equal(current.status, "ready-to-upgrade");
  assert.equal(current.current, true);
  assert.equal(current.updateRequired, false);
});

test("planInstall: an intact recorded older implementation is upgradeable", () => {
  const { dir } = freshRepo("prior-renderer");
  const installed = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(installed.status, "installed");
  const markerPath = join(dir, ".git", "agent-pipeline", "pre-push-hook", "install-marker.json");
  const marker = JSON.parse(readFileSync(markerPath, "utf8"));
  const priorImpl = "#!/usr/bin/env node\n// prior generated implementation\n";
  writeFileSync(marker.implPath, priorImpl);
  marker.implSha256 = createHash("sha256").update(priorImpl, "utf8").digest("hex");
  writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`);
  const plan = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(plan.status, "ready-to-upgrade");
});

test("planInstall: an impl or marker discrepancy is foreign and applyInstall leaves the hook untouched", () => {
  const cases = [
    {
      name: "impl",
      mutate: (install) => writeFileSync(install.implPath, "export const tampered = true;\n"),
    },
    {
      name: "marker",
      mutate: (install) => {
        const marker = JSON.parse(readFileSync(install.markerPath, "utf8"));
        marker.implSha256 = "0".repeat(64);
        writeFileSync(install.markerPath, `${JSON.stringify(marker, null, 2)}\n`);
      },
    },
  ];
  for (const { name, mutate } of cases) {
    const { dir } = freshRepo(`modified-${name}`);
    const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
    assert.equal(install.status, "installed");
    const hookBefore = readFileSync(install.hookPath, "utf8");
    mutate(install);
    const plan = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
    assert.equal(plan.status, "foreign-hook-present", `${name} discrepancy must fail closed`);
    const result = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
    assert.equal(result.status, "refused-foreign-hook");
    assert.equal(readFileSync(install.hookPath, "utf8"), hookBefore, `${name} discrepancy must not overwrite the hook`);
  }
});

// ---- generated content sanity -----------------------------------------------------------

test("renderShim: execs the impl file with an absolute, JSON-quoted path", () => {
  const shim = renderShim("/abs/path/impl.mjs");
  assert.match(shim, /^#!\/bin\/sh/);
  assert.match(shim, /exec node "\/abs\/path\/impl\.mjs" "\$@"/);
});

// NVA-PREPUSHVISIBLE-1: this assertion used to pin the exact defect a PO hardening test
// found -- an agent reading the refusal, copying the `--no-verify` hint it named, and
// pushing anyway. It is deliberately changed (per this task's briefing) to assert the
// opposite: the printed, agent-facing refusal no longer teaches the bypass flag, and any
// mention of an override is unmistakably marked as a human-operator-only action an agent
// must not take. The file's own design-rationale header comment (a separate concern, read
// by a maintainer inspecting source, never printed at push time) is deliberately NOT in
// scope here -- only the text `block()` actually prints is isolated and checked.
test("renderImpl: the agent-facing refusal marks any override as human-operator-only, without naming the bypass flag as an instruction", () => {
  const impl = renderImpl("/abs/lib");
  const blockStart = impl.indexOf("function block(lines) {");
  const blockEnd = impl.indexOf("\n}\n", blockStart);
  assert.ok(blockStart !== -1 && blockEnd !== -1, "block()'s own function body must be present in the generated source");
  const printedRefusal = impl.slice(blockStart, blockEnd);
  assert.doesNotMatch(printedRefusal, /--no-verify/, "the printed refusal must never teach the exact bypass flag");
  assert.match(printedRefusal, /HUMAN OPERATOR ONLY/);
  assert.match(printedRefusal, /agent MUST NOT/);
});

// ---- decline recording (NVA-PREPUSHOFFER-1) ---------------------------------------------

test("applyDecline: records a decline marker with a timestamp, no name/credential", () => {
  const { dir } = freshRepo("decline-record");
  const result = applyDecline({ rootDir: dir });
  assert.equal(result.status, "declined");
  assert.match(result.declinedAt, /^\d{4}-\d{2}-\d{2}T/);
  const res = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: dir, encoding: "utf8" });
  const commonDir = res.stdout.trim();
  const markerPath = join(commonDir, "agent-pipeline", "pre-push-hook", "decline-marker.json");
  assert.ok(existsSync(markerPath));
  const marker = JSON.parse(readFileSync(markerPath, "utf8"));
  assert.equal(marker.schema, DECLINE_MARKER_SCHEMA);
  assert.deepEqual(Object.keys(marker).sort(), ["declinedAt", "schema"]);
});

test("planDecline: read-only, repository-unresolved when no git repo present", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-push-hook-plandecline-norepo-"));
  const plan = planDecline({ rootDir: dir });
  assert.equal(plan.status, "repository-unresolved");
});

test("planInstall: reports 'declined' distinctly from 'ready' after a decline is recorded", () => {
  const { dir } = freshRepo("decline-then-plan");
  const before = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(before.status, "ready");
  const decline = applyDecline({ rootDir: dir });
  assert.equal(decline.status, "declined");
  const after = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(after.status, "declined");
  assert.equal(after.declinedAt, decline.declinedAt);
});

test("applyInstall: installing after a decline succeeds (declining is not a permanent refusal)", () => {
  const { dir } = freshRepo("decline-then-install");
  const decline = applyDecline({ rootDir: dir });
  assert.equal(decline.status, "declined");
  const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(install.status, "installed");
  assert.ok(existsSync(install.hookPath));
});

test("planInstall: a decline marker never suppresses an already-installed hook", () => {
  const { dir } = freshRepo("decline-does-not-suppress-installed");
  const install = applyInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(install.status, "installed");
  // A stale decline record from before this install (or written by mistake
  // afterward) must not make planInstall report "declined" once the hook is
  // actually present -- hook-presence checks run first (see planInstall).
  const decline = applyDecline({ rootDir: dir });
  assert.equal(decline.status, "declined");
  const plan = planInstall({ rootDir: dir, pluginLibDir: PLUGIN_LIB_DIR });
  assert.equal(plan.status, "ready-to-upgrade");
  assert.notEqual(plan.status, "declined");
});

// A-S2b (HOOKREFRESH, PO decision M): the --install CLI must report the refusal code the install
// path actually threw. The CLI offers no dependency seam of its own, so the throwing dependency is
// injected from outside with a Node module-customization hook: the child resolves
// `lib/hardened-private-directory.mjs` to a stub whose `ensureHardenedPrivateDirectory` throws an
// error carrying the typed code PB-WINDOWS-ASSURANCE (the real helper throws exactly that code on win32).
test("--install CLI: a typed refusal thrown by the install path is reported as its own code (PB-WINDOWS-ASSURANCE), exit 1", () => {
  const workDir = mkdtempSync(join(tmpdir(), "prepush-typed-refusal-"));
  try {
    const repoDir = join(workDir, "repo");
    mkdirSync(repoDir);
    const init = spawnSync("git", ["init", "-q"], { cwd: repoDir, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const stubSource = 'export function ensureHardenedPrivateDirectory() { throw Object.assign(new Error("fixture: private-state assurance refused"), { code: "PB-WINDOWS-ASSURANCE" }); }';
    const hooksSource = [
      `const STUB_URL = ${JSON.stringify(`data:text/javascript,${encodeURIComponent(stubSource)}`)};`,
      "export async function resolve(specifier, context, nextResolve) {",
      "  const resolved = await nextResolve(specifier, context);",
      '  return resolved.url.endsWith("/lib/hardened-private-directory.mjs") ? { url: STUB_URL, shortCircuit: true } : resolved;',
      "}",
    ].join("\n");
    const preloadPath = join(workDir, "inject-typed-refusal.mjs");
    writeFileSync(preloadPath, [
      'import { register } from "node:module";',
      `register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hooksSource)}`)});`,
    ].join("\n"), "utf8");
    // TR-J-T3c: the frozen installer. The injected stub resolves by the `/lib/hardened-private-directory.mjs` suffix, which
    // the copy's lib shares, and the typed refusal is thrown before any snapshot, so the assertions below are unchanged.
    const installer = join(FROZEN_PLUGIN_ROOT, "scripts", "pre-push-hook-install.mjs");
    const result = spawnSync(process.execPath, ["--import", pathToFileURL(preloadPath).href, installer, "--install"], {
      cwd: repoDir,
      encoding: "utf8",
      timeout: 60000,
    });
    let payload;
    try {
      payload = JSON.parse(result.stdout);
    } catch {
      assert.fail(`stdout must be one JSON object; got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
    }
    assert.equal(payload.status, "refused");
    assert.equal(payload.code, "PB-WINDOWS-ASSURANCE");
    assert.equal(result.status, 1, `exit code (stderr: ${result.stderr})`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
