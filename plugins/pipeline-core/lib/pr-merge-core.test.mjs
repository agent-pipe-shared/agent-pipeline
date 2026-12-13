// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";

const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const OTHER_COMMIT = "c".repeat(40);
const MERGE_COMMIT = "d".repeat(40);
const PLAN_SHA = "1".repeat(64);
const SPEC_SHA = "2".repeat(64);
const NOW = "2026-12-01T12:00:00.000Z";
const EXPIRES = "2026-12-01T15:00:00.000Z";
const FEATURE_ID = "feat-pr-merge";
const HEAD_REF = "refs/heads/feat/pr-merge";
const BASE_REF = "refs/heads/main";
const REMOTE_URL = "https://github.com/example-org/example-repo.git";
const REPO_FP = createHash("sha256").update(REMOTE_URL).digest("hex");

const canonical = (v) => Array.isArray(v)
  ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object"
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
    : JSON.stringify(v);

const sha256Hex = (v) => createHash("sha256").update(v).digest("hex");

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { publicPem, privatePem, privateKey, publicKeySha256: sha256Hex(publicPem) };
}

function initRepo(t, { remoteUrl = REMOTE_URL, withBare = false, withFeatureCommit = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pr-merge-core-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "repo");
  const bare = join(base, "remote.git");
  mkdirSync(root, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "specs", FEATURE_ID), { recursive: true });
  writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat model\n");
  writeFileSync(join(root, "specs", FEATURE_ID, "prd.md"), "# PRD\n");
  writeFileSync(join(root, "specs", FEATURE_ID, "spec.md"), "# Spec\n");
  git("add", ".");
  git("commit", "-qm", "init");
  if (withBare) {
    execFileSync("git", ["init", "-q", "--bare", bare]);
    git("remote", "add", "origin", bare);
    git("push", "-q", "origin", "HEAD:refs/heads/main");
  } else {
    git("remote", "add", "origin", remoteUrl);
  }
  if (withFeatureCommit) {
    git("checkout", "-qb", "feat/pr-merge");
    writeFileSync(join(root, "feature.txt"), "feature change\n");
    git("add", "feature.txt");
    git("commit", "-qm", "feature work");
  }
  const commit = git("rev-parse", "HEAD");
  const tree = git("rev-parse", "HEAD^{tree}");
  const effectiveRemoteUrl = git("remote", "get-url", "--push", "origin");
  const repoFingerprint = sha256Hex(effectiveRemoteUrl);
  return { base, root, bare, git, commit, tree, repoFingerprint };
}

async function buildSignedPushApproval({ root, key, remote = "origin", destination = HEAD_REF, candidate, prMerge, featureId = FEATURE_ID, planSha256 = PLAN_SHA, specSha256 = SPEC_SHA, expiresAt = EXPIRES }) {
  const { criticalActionSha256, criticalActionSubjectSha256 } = await import("./critical-action-approval-request.mjs");
  const { createPoApprovalIntent } = await import("./po-approval-proof.mjs");
  const tmPath = "project/push-threat-model.md";
  const threatModel = { path: tmPath, sha256: sha256Hex(readFileSync(join(root, tmPath))) };
  const subject = { sourceCommit: candidate.commit, remote, destination, threatModel, ...(prMerge === undefined ? {} : { prMerge }) };
  const action = { kind: "push", subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate, subject }), expiresAt };
  const intent = createPoApprovalIntent({ kind: "critical-action", featureId, planSha256, specSha256, candidate, policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved" });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference: "po-key-1", publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), key.privateKey).toString("base64") };
  const proofSha256 = sha256Hex(canonical(proof));
  const record = { approvedBy: "Fixture PO", approvedAt: NOW, forCommit: candidate.commit, criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof }, remote, destination, threatModel, ...(prMerge === undefined ? {} : { prMerge }) };
  const state = { activeFeature: { id: featureId }, planApproval: { poGateAuthority: { planSha256, specSha256 } }, pushApproval: { lastApproved: record }, criticalProofConsumption: [{ proofSha256, kind: "push", consumedAt: NOW }] };
  return { record, state, threatModel, action, intent, proof };
}

function makeOpensslStub(key) {
  return (cmd, args) => {
    const namesPoKey = Array.isArray(args) && args.some((a) => /po-private\.pem$/u.test(String(a)));
    if (cmd === "openssl" && namesPoKey && args[0] === "pkey" && args.includes("-pubout")) {
      return { status: 0, stdout: key.publicPem, stderr: "" };
    }
    if (cmd === "openssl" && namesPoKey && args[0] === "pkeyutl" && args.includes("-sign")) {
      const inIdx = args.indexOf("-in");
      const outIdx = args.indexOf("-out");
      const data = readFileSync(args[inIdx + 1]);
      const sig = sign(null, data, key.privateKey);
      writeFileSync(args[outIdx + 1], sig);
      return { status: 0, stdout: "", stderr: "" };
    }
    return spawnSync(cmd, args, { encoding: "utf8" });
  };
}

function writePolicy(root, { schema = "pipeline.critical-human-proof-policy.v3", key = null, waived = false, commitUserYaml = false } = {}) {
  const policy = schema === "pipeline.critical-human-proof-policy.v1"
    ? { schema, requiredKinds: ["push", "deploy", "publication"], ...(key ? { trustAnchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } } : {}) }
    : { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push", "deploy", "publication"], waivedKinds: waived ? [{ kind: "push", reason: "fixture chat waiver for pr-merge test" }] : [], trustAnchors: key ? [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] : [] };
  writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify(policy, null, 2)}\n`);
  if (commitUserYaml) {
    writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  human_approval: chat\n");
    execFileSync("git", ["-C", root, "add", "pipeline.user.yaml", "project/critical-human-proof.json"]);
    execFileSync("git", ["-C", root, "commit", "-qm", "commit chat approval mode"]);
  }
}

function makeExternalKeyDir(t, key) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pr-merge-keys-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const keyDir = join(base, "keys");
  const home = join(base, "home");
  mkdirSync(keyDir, { recursive: true });
  mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
  const encrypted = key.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "fixture-passphrase" });
  writeFileSync(join(keyDir, "po-private.pem"), encrypted, { mode: 0o600 });
  writeFileSync(join(keyDir, "po-public.pem"), key.publicPem, { mode: 0o600 });
  writeFileSync(join(keyDir, "trust-policy.json"), JSON.stringify({ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256, humanName: "Fixture PO" }, null, 2));
  writeFileSync(join(home, ".agent-pipeline", "machine.json"), JSON.stringify({ schema: "pipeline.machine-plane.v1", poKeyDirectory: keyDir, pushApprovalDefault: "signature", routing: null, language: null, session: null, usage: null, updatedAt: NOW }));
  return { keyDir, home };
}

const cases = [
  {
    id: "PMC01",
    name: "pr-merge-core schema constants, validatePrMergeBinding and buildPrMergeBinding enforce closed binding rules",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      assert.equal(m.PR_MERGE_BINDING_SCHEMA, "pipeline.pr-merge-binding.v1");
      assert.equal(m.PR_MERGE_REQUEST_SCHEMA, "pipeline.pr-merge-request.v1");
      assert.equal(m.PR_MERGE_RESULT_SCHEMA, "pipeline.pr-merge-result.v1");
      assert.deepEqual(m.PR_MERGE_METHODS, ["merge", "squash", "rebase"]);
      assert.equal(m.PR_MERGE_KIND, "pr-merge");

      const built = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, repositoryFingerprint: REPO_FP });
      assert.deepEqual(built, {
        schema: "pipeline.pr-merge-binding.v1",
        baseRef: BASE_REF,
        mergeMethod: "merge",
        deleteRemoteBranch: false,
        repositoryFingerprint: REPO_FP,
      });
      assert.equal(m.validatePrMergeBinding(built), true);
      assert.equal(m.validatePrMergeBinding({ ...built, extra: 1 }), false);
      assert.equal(m.validatePrMergeBinding({ ...built, baseRef: "main" }), false);
      assert.equal(m.validatePrMergeBinding({ ...built, baseRef: "refs/heads/a..b" }), false);
      assert.equal(m.validatePrMergeBinding({ ...built, mergeMethod: "fast-forward" }), false);
      assert.equal(m.validatePrMergeBinding({ ...built, deleteRemoteBranch: "false" }), false);
      assert.equal(m.validatePrMergeBinding({ ...built, repositoryFingerprint: "xyz" }), false);
      assert.throws(() => m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: BASE_REF, repositoryFingerprint: REPO_FP }));
    },
  },
  {
    id: "PMC02",
    name: "parseGitHubRepoCoordinates and readProjectBranchModel parse valid forms and fail closed on invalid inputs",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      assert.deepEqual(m.parseGitHubRepoCoordinates("https://github.com/octocat/hello-world.git"), { owner: "octocat", repo: "hello-world", host: "github.com" });
      assert.deepEqual(m.parseGitHubRepoCoordinates("https://github.com/octocat/hello-world"), { owner: "octocat", repo: "hello-world", host: "github.com" });
      assert.deepEqual(m.parseGitHubRepoCoordinates("git@github.com:octocat/hello-world.git"), { owner: "octocat", repo: "hello-world", host: "github.com" });
      assert.deepEqual(m.parseGitHubRepoCoordinates("ssh://git@github.com/octocat/hello-world.git"), { owner: "octocat", repo: "hello-world", host: "github.com" });
      assert.deepEqual(m.parseGitHubRepoCoordinates("ssh://git@github.com:22/octocat/hello-world"), { owner: "octocat", repo: "hello-world", host: "github.com" });
      for (const bad of ["", null, undefined, "/tmp/bare.git", "file:///tmp/bare.git", "http://github.com/a/b", "https://github.com/only-owner", "https://github.com/a/b/c", "https://github.com/a/b?x=1"]) {
        assert.equal(m.parseGitHubRepoCoordinates(bad), null, `expected null for ${String(bad)}`);
      }

      const root = realpathSync(mkdtempSync(join(tmpdir(), "branch-model-")));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      assert.equal(m.readProjectBranchModel(root), null);
      mkdirSync(join(root, ".claude"), { recursive: true });
      writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({ branchModel: "feature-branch" }));
      assert.equal(m.readProjectBranchModel(root), "feature-branch");
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ branchModel: "pr-flow" }));
      assert.equal(m.readProjectBranchModel(root), "pr-flow");
    },
  },
  {
    id: "PMC03",
    name: "createPrMergeRequest, validatePrMergeRequest and describePrMergeRequest round-trip canonically and reject tampering",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      const req = m.createPrMergeRequest({
        featureId: FEATURE_ID,
        candidate: { commit: COMMIT, tree: TREE },
        prNumber: 42,
        remote: "origin",
        repositoryFingerprint: REPO_FP,
        headRef: HEAD_REF,
        baseRef: BASE_REF,
        mergeMethod: "squash",
        deleteRemoteBranch: true,
        expiresAt: EXPIRES,
      });
      assert.equal(req.schema, m.PR_MERGE_REQUEST_SCHEMA);
      assert.equal(req.approvalIntent.value.kind, m.PR_MERGE_KIND);
      assert.equal(req.intentSha256, req.approvalIntent.sha256);
      assert.equal(m.validatePrMergeRequest(req), true);
      assert.equal(m.validatePrMergeRequest({ ...req, prNumber: 43 }), false);
      assert.equal(m.describePrMergeRequest(req, "0".repeat(64)), null);
      assert.equal(m.describePrMergeRequest({ ...req, mergeMethod: "rebase" }, req.intentSha256), null);

      const desc = m.describePrMergeRequest(req, req.intentSha256);
      assert.equal(desc?.resolved, true);
      const joined = desc.lines.join("\n");
      for (const expected of ["#42", COMMIT, TREE, "origin", REPO_FP, `${HEAD_REF} -> ${BASE_REF}`, "squash", "true", "no local checkout switch", EXPIRES]) {
        assert.ok(joined.includes(expected), `missing ${expected} in:\n${joined}`);
      }
    },
  },
  {
    id: "PMC04",
    name: "prMergeConfirmationLines discloses binding in en/de for push with prMerge and returns [] otherwise",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      const binding = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "rebase", deleteRemoteBranch: true, repositoryFingerprint: REPO_FP });
      assert.deepEqual(m.prMergeConfirmationLines("deploy", { prMerge: binding }, "en"), []);
      assert.deepEqual(m.prMergeConfirmationLines("push", { remote: "origin", destination: HEAD_REF }, "en"), []);
      assert.deepEqual(m.prMergeConfirmationLines("push", { prMerge: { ...binding, baseRef: "bad" } }, "en"), []);
      for (const lang of ["en", "de"]) {
        const lines = m.prMergeConfirmationLines("push", { remote: "origin", destination: HEAD_REF, prMerge: binding }, lang);
        const text = lines.join("\n");
        assert.ok(lines.length >= 4);
        assert.ok(text.includes(BASE_REF));
        assert.ok(text.includes("rebase"));
        assert.ok(text.includes("true"));
        assert.ok(text.includes(REPO_FP));
      }
    },
  },
  {
    id: "PMC05",
    name: "classifyPrReadiness fails closed on fork/repo mismatch, state, draft, ref and commit mismatches, and handles already-merged",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      const basePr = {
        state: "OPEN",
        isDraft: false,
        isCrossRepository: false,
        headRepositoryOwner: { login: "example-org" },
        headRepository: { name: "example-repo" },
        headRefName: "feat/pr-merge",
        headRefOid: COMMIT,
        baseRefName: "main",
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
        statusCheckRollup: [],
      };
      const baseArgs = { pr: basePr, expectedOwner: "example-org", expectedRepo: "example-repo", expectedHeadBranch: "feat/pr-merge", expectedBaseBranch: "main", expectedHeadCommit: COMMIT };

      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, isCrossRepository: true } }).ok, false);
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, isCrossRepository: undefined, headRepositoryOwner: undefined } }).ok, false);
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, headRepositoryOwner: { login: "fork-owner" } } }).ok, false);
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, state: "CLOSED" } }).code, "PR-MERGE-NOT-OPEN");
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, isDraft: true } }).code, "PR-MERGE-DRAFT");
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, headRefName: "other" } }).code, "PR-MERGE-HEAD-REF-MISMATCH");
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, headRefOid: OTHER_COMMIT } }).code, "PR-MERGE-HEAD-COMMIT-MISMATCH");
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, baseRefName: "develop" } }).code, "PR-MERGE-BASE-REF-MISMATCH");

      const merged = m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, state: "MERGED", mergeCommit: { oid: MERGE_COMMIT }, mergedAt: NOW } });
      assert.deepEqual(merged, { ok: true, state: "already-merged", mergeCommit: MERGE_COMMIT, mergedAt: NOW });
      assert.equal(m.classifyPrReadiness({ ...baseArgs, pr: { ...basePr, state: "MERGED", headRefOid: OTHER_COMMIT } }).code, "PR-MERGE-NOT-OPEN");
    },
  },
  {
    id: "PMC06",
    name: "classifyPrReadiness handles conflicts/checks/policy/ready, and buildPrMergeArgv/buildRemoteBranchDeleteApiArgv render exact safe args",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      const basePr = {
        state: "OPEN", isDraft: false, isCrossRepository: false,
        headRepositoryOwner: { login: "org" }, headRepository: { name: "repo" },
        headRefName: "feat/x", headRefOid: COMMIT, baseRefName: "main",
        mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", statusCheckRollup: [],
      };
      const call = (overrides) => m.classifyPrReadiness({ pr: { ...basePr, ...overrides }, expectedOwner: "org", expectedRepo: "repo", expectedHeadBranch: "feat/x", expectedBaseBranch: "main", expectedHeadCommit: COMMIT });

      assert.equal(call({ mergeable: "CONFLICTING" }).code, "PR-MERGE-CONFLICT");
      const pending = call({ statusCheckRollup: [{ __typename: "CheckRun", status: "IN_PROGRESS", conclusion: null }] });
      assert.equal(pending.ok, false);
      assert.equal(pending.code, "PR-MERGE-CHECKS-PENDING");
      assert.equal(pending.retryable, true);
      assert.equal(call({ statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" }] }).code, "PR-MERGE-CHECKS-FAILED");
      assert.equal(call({ statusCheckRollup: [{ __typename: "StatusContext", state: "ERROR" }] }).code, "PR-MERGE-CHECKS-FAILED");
      assert.equal(call({ mergeStateStatus: "BLOCKED" }).code, "PR-MERGE-POLICY-BLOCKED");
      assert.deepEqual(call({ statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }] }), { ok: true, state: "ready" });

      const mergeArgv = m.buildPrMergeArgv({ prNumber: 17, mergeMethod: "squash", headCommit: COMMIT });
      assert.deepEqual(mergeArgv, ["pr", "merge", "17", "--squash", "--match-head-commit", COMMIT]);
      for (const forbidden of ["--delete-branch", "--admin", "--auto", "--repo"]) assert.equal(mergeArgv.includes(forbidden), false);
      assert.deepEqual(m.buildRemoteBranchDeleteApiArgv({ owner: "org.name", repo: "repo+1", headBranch: "feat/a b" }), ["api", "-X", "DELETE", "repos/org.name/repo%2B1/git/refs/heads/feat/a%20b"]);
    },
  },
  {
    id: "PMC07",
    name: "authorizeRecordedPush binds prMerge to remote fingerprint and signed subject, failing closed on drift or tamper",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const auth = await import("./critical-action-authorization.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key });
      const prMerge = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint });
      const { record, state } = await buildSignedPushApproval({ root: repo.root, key, candidate: { commit: repo.commit, tree: repo.tree }, prMerge });

      const ok = auth.authorizeRecordedPush({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", destination: HEAD_REF, now: NOW });
      assert.equal(ok.authorized, true);
      assert.equal(ok.code, "PUSH-PROOF-VERIFIED");
      assert.deepEqual(ok.prMerge, prMerge);

      const tampered = structuredClone(state);
      tampered.pushApproval.lastApproved.prMerge.mergeMethod = "rebase";
      assert.equal(auth.authorizeRecordedPush({ projectDir: repo.root, state: tampered, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", destination: HEAD_REF, now: NOW }).code, "PUSH-PROOF-SUBJECT-MISMATCH");

      repo.git("remote", "set-url", "origin", "https://github.com/example-org/drifted-repo.git");
      assert.equal(auth.authorizeRecordedPush({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", destination: HEAD_REF, now: NOW }).code, "PUSH-PROOF-BINDING-MISMATCH");
    },
  },
  {
    id: "PMC08",
    name: "authorizeRecordedChatPush validates prMerge and authorizeRecordedPrMerge refuses plain push approvals",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const auth = await import("./critical-action-authorization.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key, commitUserYaml: true });
      const commit = repo.git("rev-parse", "HEAD");
      const tree = repo.git("rev-parse", "HEAD^{tree}");
      const prMerge = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "merge", deleteRemoteBranch: false, repositoryFingerprint: repo.repoFingerprint });
      const tmPath = "project/push-threat-model.md";
      const threatModel = { path: tmPath, sha256: sha256Hex(readFileSync(join(repo.root, tmPath))) };
      const chatApproval = {
        approvedBy: "Fixture PO", approvedAt: NOW, forCommit: commit, criticalProof: null,
        remote: "origin", destination: HEAD_REF, threatModel, prMerge,
        humanApproval: { kind: "push", mode: "chat-attributed-unattested", approvedBy: "Fixture PO" },
        criticalProofWaiver: { kind: "push", mode: "chat-attributed-unattested", source: "pipeline.user.yaml" },
      };
      const chatRes = auth.authorizeRecordedChatPush({ projectDir: repo.root, state: { pushApproval: { lastApproved: chatApproval } }, candidate: { commit, tree }, remote: "origin", destination: HEAD_REF });
      assert.equal(chatRes.authorized, true);
      assert.deepEqual(chatRes.prMerge, prMerge);

      const plainChat = { ...chatApproval };
      delete plainChat.prMerge;
      const refusedChat = auth.authorizeRecordedPrMerge({ projectDir: repo.root, state: { pushApproval: { lastApproved: plainChat } }, candidate: { commit, tree }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, repositoryFingerprint: repo.repoFingerprint, now: NOW });
      assert.equal(refusedChat.authorized, false);
      assert.equal(refusedChat.code, "PR-MERGE-NOT-AUTHORIZED");

      writeFileSync(join(repo.root, "pipeline.user.yaml"), "gates:\n  human_approval: signature\n");
      repo.git("add", "pipeline.user.yaml");
      repo.git("commit", "-qm", "restore signature mode");
      writePolicy(repo.root, { key, waived: false });
      const commit2 = repo.git("rev-parse", "HEAD");
      const tree2 = repo.git("rev-parse", "HEAD^{tree}");
      const { state: plainSigned } = await buildSignedPushApproval({ root: repo.root, key, candidate: { commit: commit2, tree: tree2 } });
      const refusedSigned = auth.authorizeRecordedPrMerge({ projectDir: repo.root, state: plainSigned, candidate: { commit: commit2, tree: tree2 }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, repositoryFingerprint: repo.repoFingerprint, now: NOW });
      assert.equal(refusedSigned.authorized, false);
      assert.equal(refusedSigned.code, "PR-MERGE-NOT-AUTHORIZED");
    },
  },
  {
    id: "PMC09",
    name: "authorizeRecordedPrMerge checks exact prMerge fields and refuses chat mode without waiver",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const auth = await import("./critical-action-authorization.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key });
      const prMerge = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint });
      const { state } = await buildSignedPushApproval({ root: repo.root, key, candidate: { commit: repo.commit, tree: repo.tree }, prMerge });

      const ok = auth.authorizeRecordedPrMerge({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint, now: NOW });
      assert.equal(ok.authorized, true);
      assert.deepEqual(ok.prMerge, prMerge);

      assert.equal(auth.authorizeRecordedPrMerge({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", headRef: HEAD_REF, baseRef: "refs/heads/other", mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint, now: NOW }).code, "PR-MERGE-BINDING-MISMATCH");
      assert.equal(auth.authorizeRecordedPrMerge({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint, now: NOW }).code, "PR-MERGE-BINDING-MISMATCH");
      assert.equal(auth.authorizeRecordedPrMerge({ projectDir: repo.root, state, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false, repositoryFingerprint: repo.repoFingerprint, now: NOW }).code, "PR-MERGE-BINDING-MISMATCH");

      // Chat-only record is refused when signature policy is active (no waiver).
      const tmPath = "project/push-threat-model.md";
      const threatModel = { path: tmPath, sha256: sha256Hex(readFileSync(join(repo.root, tmPath))) };
      const chatOnlyState = { pushApproval: { lastApproved: { approvedBy: "PO", approvedAt: NOW, forCommit: repo.commit, criticalProof: null, remote: "origin", destination: HEAD_REF, threatModel, prMerge } } };
      assert.equal(auth.authorizeRecordedPrMerge({ projectDir: repo.root, state: chatOnlyState, candidate: { commit: repo.commit, tree: repo.tree }, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint, now: NOW }).authorized, false);
    },
  },
  {
    id: "PMC10",
    name: "critical-action-approval-card discloses prMerge on push card and exports PUSH_PR_MERGE_PURPOSE_KIND & PR_MERGE_PURPOSE_KIND",
    run: async () => {
      const m = await import("./pr-merge-core.mjs");
      const card = await import("./critical-action-approval-card.mjs");
      const prMerge = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: REPO_FP });
      const baseSubject = { sourceCommit: COMMIT, remote: "origin", destination: HEAD_REF, threatModel: { path: "project/push-threat-model.md", sha256: PLAN_SHA } };

      const plain = card.criticalActionApprovalCard({ kind: "push", candidate: { commit: COMMIT, tree: TREE }, expiresAt: EXPIRES, featureId: FEATURE_ID, subject: baseSubject, language: "en" }).join("\n");
      const withMergeEn = card.criticalActionApprovalCard({ kind: "push", candidate: { commit: COMMIT, tree: TREE }, expiresAt: EXPIRES, featureId: FEATURE_ID, subject: { ...baseSubject, prMerge }, language: "en" }).join("\n");
      const withMergeDe = card.criticalActionApprovalCard({ kind: "push", candidate: { commit: COMMIT, tree: TREE }, expiresAt: EXPIRES, featureId: FEATURE_ID, subject: { ...baseSubject, prMerge }, language: "de" }).join("\n");
      assert.ok(!plain.includes("squash"));
      for (const text of [withMergeEn, withMergeDe]) {
        assert.ok(text.includes(BASE_REF));
        assert.ok(text.includes("squash"));
        assert.ok(text.includes("true"));
      }
      assert.doesNotMatch(withMergeEn, /\b(Sie|Ihr|nicht|und)\b/u);
      assert.match(withMergeDe, /Sie|Ihr/u);

      assert.equal(card.PUSH_PR_MERGE_PURPOSE_KIND, "push-pr-merge");
      assert.equal(card.PR_MERGE_PURPOSE_KIND, "pr-merge");
      assert.equal(card.SIGNATURE_HANDOVER_KINDS.includes("push-pr-merge"), false);
      assert.equal(card.SIGNATURE_HANDOVER_KINDS.includes("pr-merge"), false);
      for (const kind of [card.PUSH_PR_MERGE_PURPOSE_KIND, card.PR_MERGE_PURPOSE_KIND]) {
        for (const language of ["en", "de"]) {
          const purpose = card.signatureHandoverPurpose({ kind, language });
          assert.ok(purpose && typeof purpose.text === "string" && purpose.text.length > 40);
          assert.equal(purpose.lines.every((line) => line.length > 0 && line.length <= 72), true);
        }
      }
    },
  },
  {
    id: "PMC11",
    name: "po-human-approval-core authorizeCriticalPushCommand omits --subject when null and includes it when supplied",
    run: async () => {
      const core = await import("./po-human-approval-core.mjs");
      const common = { repoRoot: "/tmp/repo", featureId: FEATURE_ID, plan: "specs/f/prd.md", spec: "specs/f/spec.md", subjectSha256: PLAN_SHA, expiresAt: EXPIRES, launcher: "/plugin/scripts/po-human-approval.mjs" };
      const withoutSubject = core.authorizeCriticalPushCommand(common);
      const explicitNull = core.authorizeCriticalPushCommand({ ...common, subjectFile: null });
      assert.equal(withoutSubject.command, explicitNull.command);
      assert.equal(withoutSubject.command.includes("--subject "), false);
      const withSubject = core.authorizeCriticalPushCommand({ ...common, subjectFile: "scratch/push-subject.json" });
      assert.ok(withSubject.command.includes("--subject scratch/push-subject.json"));
    },
  },
  {
    id: "PMC12",
    name: "po-human-approval authorize-critical discloses prMerge details when --subject carries prMerge",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const { runHumanApproval } = await import("../scripts/po-human-approval.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key });
      const { keyDir, home } = makeExternalKeyDir(t, key);
      const prMerge = m.buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod: "squash", deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint });
      const tmPath = "project/push-threat-model.md";
      const subjectObj = { sourceCommit: repo.commit, remote: "origin", destination: HEAD_REF, threatModel: { path: tmPath, sha256: sha256Hex(readFileSync(join(repo.root, tmPath))) }, prMerge };
      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      writeFileSync(join(repo.root, "scratch", "push-subject.json"), JSON.stringify(subjectObj, null, 2));
      writeFileSync(join(repo.root, "project", "pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0", planApproved: true,
        activeFeature: { id: FEATURE_ID, planPath: `specs/${FEATURE_ID}/prd.md`, phase: "implementation" },
        planApproval: { poGateAuthority: { planSha256: sha256Hex(readFileSync(join(repo.root, `specs/${FEATURE_ID}/prd.md`))), specSha256: sha256Hex(readFileSync(join(repo.root, `specs/${FEATURE_ID}/spec.md`))) } },
      }, null, 2));
      repo.git("add", ".");
      repo.git("commit", "-qm", "commit state");

      const captured = [];
      const origWrite = process.stdout.write;
      process.stdout.write = (chunk, ...rest) => {
        captured.push(String(chunk));
        const cb = rest.find((x) => typeof x === "function");
        if (cb) cb();
        return true;
      };
      let res;
      try {
        res = runHumanApproval([
          "authorize-critical", "--repo-root", repo.root, "--directory", keyDir, "--feature-id", FEATURE_ID,
          "--plan", `specs/${FEATURE_ID}/prd.md`, "--spec", `specs/${FEATURE_ID}/spec.md`, "--kind", "push",
          "--subject", "scratch/push-subject.json", "--expires-at", EXPIRES,
        ], { isTTY: true, homedirFn: () => home, spawn: makeOpensslStub(key), observeCandidate: () => ({ commit: repo.git("rev-parse", "HEAD"), tree: repo.git("rev-parse", "HEAD^{tree}") }) });
      } finally {
        process.stdout.write = origWrite;
      }
      assert.equal(res.ok, true);
      const output = captured.join("");
      assert.ok(output.includes(BASE_REF), output);
      assert.ok(output.includes("squash"), output);
      assert.ok(output.includes(REPO_FP.slice(0, 16)) || output.includes(repo.repoFingerprint), output);
    },
  },
  {
    id: "PMC13",
    name: "po-human-approval sign-intent signs valid PR_MERGE_REQUEST_SCHEMA requests and rejects tampered requests",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const { runHumanApproval } = await import("../scripts/po-human-approval.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key });
      const { keyDir, home } = makeExternalKeyDir(t, key);
      repo.git("add", ".");
      repo.git("commit", "-qm", "commit policy");

      const req = m.createPrMergeRequest({
        featureId: FEATURE_ID, candidate: { commit: repo.commit, tree: repo.tree }, prNumber: 99,
        remote: "origin", repositoryFingerprint: repo.repoFingerprint, headRef: HEAD_REF, baseRef: BASE_REF,
        mergeMethod: "rebase", deleteRemoteBranch: false, expiresAt: EXPIRES,
      });
      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      writeFileSync(join(repo.root, "scratch", "pr-merge-request-99.json"), JSON.stringify(req, null, 2));

      const captured = [];
      const origWrite = process.stdout.write;
      process.stdout.write = (chunk, ...rest) => {
        captured.push(String(chunk));
        const cb = rest.find((x) => typeof x === "function");
        if (cb) cb();
        return true;
      };
      let res;
      try {
        res = runHumanApproval([
          "sign-intent", "--repo-root", repo.root, "--directory", keyDir, "--request", "scratch/pr-merge-request-99.json",
        ], { isTTY: true, homedirFn: () => home, spawn: makeOpensslStub(key) });
      } finally {
        process.stdout.write = origWrite;
      }
      assert.equal(res.ok, true);
      assert.equal(res.intentSha256, req.intentSha256);
      assert.equal(readFileSync(res.paths.scratchProofPath, "utf8").includes(req.intentSha256), true);
      const out = captured.join("");
      assert.ok(out.includes("#99"), out);
      assert.ok(out.includes("rebase"), out);

      const tampered = { ...req, prNumber: 100 };
      writeFileSync(join(repo.root, "scratch", "pr-merge-request-bad.json"), JSON.stringify(tampered, null, 2));
      assert.throws(() => runHumanApproval([
        "sign-intent", "--repo-root", repo.root, "--directory", keyDir, "--request", "scratch/pr-merge-request-bad.json",
      ], { isTTY: true, homedirFn: () => home, spawn: makeOpensslStub(key) }));
    },
  },
  {
    id: "PMC14",
    name: "pipeline-state prepare-push-subject and approve-push (signature) bind prMerge and authorizeRecordedPrMerge verifies it",
    run: async (t) => {
      const m = await import("./pr-merge-core.mjs");
      const auth = await import("./critical-action-authorization.mjs");
      const { run } = await import("../scripts/pipeline-state.mjs");
      const { runHumanApproval } = await import("../scripts/po-human-approval.mjs");
      const repo = initRepo(t);
      const key = keypair();
      writePolicy(repo.root, { key });
      const { keyDir, home } = makeExternalKeyDir(t, key);
      const prevDirEnv = process.env.PIPELINE_PO_APPROVAL_DIRECTORY;
      process.env.PIPELINE_PO_APPROVAL_DIRECTORY = keyDir;
      t.after(() => {
        if (prevDirEnv === undefined) delete process.env.PIPELINE_PO_APPROVAL_DIRECTORY;
        else process.env.PIPELINE_PO_APPROVAL_DIRECTORY = prevDirEnv;
      });
      const prdPath = `specs/${FEATURE_ID}/prd.md`;
      const specPath = `specs/${FEATURE_ID}/spec.md`;
      writeFileSync(join(repo.root, "project", "pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0", planApproved: true,
        activeFeature: { id: FEATURE_ID, planPath: prdPath, phase: "implementation" },
        planApproval: { poGateAuthority: { planSha256: sha256Hex(readFileSync(join(repo.root, prdPath))), specSha256: sha256Hex(readFileSync(join(repo.root, specPath))) } },
      }, null, 2));
      repo.git("add", ".");
      repo.git("commit", "-qm", "commit state");
      const commit = repo.git("rev-parse", "HEAD");
      const tree = repo.git("rev-parse", "HEAD^{tree}");

      const deps = { dir: repo.root, now: () => NOW, gitHead: () => ({ ok: true, commit }), gitCandidate: () => ({ ok: true, commit, tree }) };
      // Refuses --merge-method without --pr-base and refuses --pr-base === --destination.
      assert.equal(run(["prepare-push-subject", "--by", "Fixture PO", "--remote", "origin", "--destination", HEAD_REF, "--merge-method", "squash"], deps), 2);
      assert.equal(run(["prepare-push-subject", "--by", "Fixture PO", "--remote", "origin", "--destination", BASE_REF, "--pr-base", BASE_REF], deps), 2);

      let previewRaw = "";
      const origLog = console.log;
      console.log = (...args) => { previewRaw += `${args.join(" ")}\n`; };
      try {
        assert.equal(run(["prepare-push-subject", "--by", "Fixture PO", "--remote", "origin", "--destination", HEAD_REF, "--pr-base", BASE_REF, "--merge-method", "squash", "--delete-remote-branch", "true"], deps), 0);
      } finally {
        console.log = origLog;
      }
      const preview = JSON.parse(previewRaw);
      assert.equal(m.validatePrMergeBinding(preview.subject.prMerge), true);
      assert.equal(preview.subject.prMerge.mergeMethod, "squash");
      assert.equal(preview.subject.prMerge.deleteRemoteBranch, true);

      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      writeFileSync(join(repo.root, "scratch", "push-subject.json"), JSON.stringify(preview.subject, null, 2));
      const origWrite = process.stdout.write;
      process.stdout.write = (chunk, ...rest) => { const cb = rest.find((x) => typeof x === "function"); if (cb) cb(); return true; };
      let signed;
      try {
        signed = runHumanApproval([
          "authorize-critical", "--repo-root", repo.root, "--directory", keyDir, "--feature-id", FEATURE_ID,
          "--plan", prdPath, "--spec", specPath, "--kind", "push",
          "--subject", "scratch/push-subject.json", "--subject-sha256", preview.subjectSha256, "--expires-at", EXPIRES,
        ], { isTTY: true, homedirFn: () => home, spawn: makeOpensslStub(key), observeCandidate: () => ({ commit, tree }) });
      } finally {
        process.stdout.write = origWrite;
      }
      assert.equal(signed.ok, true);

      assert.equal(run([
        "approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", HEAD_REF,
        "--pr-base", BASE_REF, "--merge-method", "squash", "--delete-remote-branch", "true",
        "--proof-request", signed.paths.request, "--proof-authority", signed.paths.authority, "--proof", signed.paths.proof,
      ], deps), 0);

      const trackedState = JSON.parse(readFileSync(join(repo.root, "project", "pipeline-state.json"), "utf8"));
      const verified = auth.authorizeRecordedPrMerge({
        projectDir: repo.root, state: trackedState, candidate: { commit, tree },
        remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash",
        deleteRemoteBranch: true, repositoryFingerprint: repo.repoFingerprint, now: NOW,
      });
      assert.equal(verified.authorized, true);
      assert.deepEqual(verified.prMerge, preview.subject.prMerge);
    },
  },
  {
    id: "PMC15",
    name: "pipeline-state approve-push (chat mode) persists prMerge and authorizeRecordedPrMerge verifies it",
    run: async (t) => {
      const auth = await import("./critical-action-authorization.mjs");
      const { run } = await import("../scripts/pipeline-state.mjs");
      const repo = initRepo(t);
      writePolicy(repo.root, { commitUserYaml: true });
      writeFileSync(join(repo.root, "project", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", planApproved: true }, null, 2));
      repo.git("add", ".");
      repo.git("commit", "-qm", "commit waiver");
      const commit = repo.git("rev-parse", "HEAD");
      const tree = repo.git("rev-parse", "HEAD^{tree}");
      const deps = { dir: repo.root, now: () => NOW, gitHead: () => ({ ok: true, commit }), gitCandidate: () => ({ ok: true, commit, tree }) };

      assert.equal(run(["approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", HEAD_REF, "--delete-remote-branch", "true"], deps), 2);
      assert.equal(run(["approve-push", "--by", "Fixture PO", "--remote", "origin", "--destination", HEAD_REF, "--pr-base", BASE_REF, "--merge-method", "rebase", "--delete-remote-branch", "false"], deps), 0);

      const trackedState = JSON.parse(readFileSync(join(repo.root, "project", "pipeline-state.json"), "utf8"));
      const verified = auth.authorizeRecordedPrMerge({
        projectDir: repo.root, state: trackedState, candidate: { commit, tree },
        remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "rebase",
        deleteRemoteBranch: false, repositoryFingerprint: repo.repoFingerprint, now: NOW,
      });
      assert.equal(verified.authorized, true);
      assert.equal(verified.code, "PUSH-PROOF-WAIVED");
      assert.equal(verified.prMerge.mergeMethod, "rebase");
    },
  },
  {
    id: "PMC16",
    name: "publication-readback-core recordPrMergeReadback writes hash-chained record with prMerge and formats lineFor",
    run: async (t) => {
      const prb = await import("./publication-readback-core.mjs");
      const repo = initRepo(t, { withBare: true, withFeatureCommit: true });
      const headCommit = repo.commit;
      repo.git("push", "-q", "origin", `HEAD:${HEAD_REF}`);
      // Advance bare remote's main ref to simulate a squash merge commit on the remote.
      const mergeCommit = repo.git("rev-parse", "HEAD^");
      const ok = prb.recordPrMergeReadback({
        root: repo.root,
        remote: "origin",
        headRef: HEAD_REF,
        baseRef: BASE_REF,
        headCommit,
        mergeCommit,
        prNumber: 12,
        mergeMethod: "squash",
        remoteBranchDeleted: true,
        mergedAt: NOW,
        targetSha256: repo.repoFingerprint,
      }, { now: () => new Date(NOW) });
      assert.equal(ok.exitCode, 0, JSON.stringify(ok.result));
      assert.equal(ok.result.status, "confirmed");
      assert.equal(ok.result.record.schema, prb.PUBLICATION_READBACK_RECORD_SCHEMA);
      assert.deepEqual(ok.result.record.prMerge, {
        prNumber: 12,
        headRef: HEAD_REF,
        baseRef: BASE_REF,
        headCommit,
        mergeCommit,
        mergeMethod: "squash",
        remoteBranchDeleted: true,
        mergedAt: NOW,
      });
      assert.match(ok.result.handoverLine, /PR #12/u);
      assert.match(ok.result.handoverLine, /squash/u);

      const inspected = prb.inspectPublicationReadback({ root: repo.root });
      assert.equal(inspected.exitCode, 0);
      assert.equal(inspected.result.count, 1);
      assert.equal(inspected.result.handoverLine, ok.result.handoverLine);

      const wrongTarget = prb.recordPrMergeReadback({
        root: repo.root, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF,
        headCommit, mergeCommit, prNumber: 12, mergeMethod: "squash",
        remoteBranchDeleted: true, mergedAt: NOW, targetSha256: "0".repeat(64),
      });
      assert.equal(wrongTarget.exitCode, 1);
      assert.equal(wrongTarget.result.code, "PRB-TARGET-MISMATCH");

      const differs = prb.recordPrMergeReadback({
        root: repo.root, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF,
        headCommit, mergeCommit: "f".repeat(40), prNumber: 12, mergeMethod: "squash",
        remoteBranchDeleted: true, mergedAt: NOW,
      });
      assert.equal(differs.exitCode, 1);
      assert.equal(differs.result.status, "differs");
    },
  },
];

registerTestCaseCompletion({ cases, fd: 3, maxBytes: 65536 });
