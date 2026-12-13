// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";

const EXECUTOR_PATH = fileURLToPath(new URL("./pr-merge-executor.mjs", import.meta.url));
const FEATURE_ID = "feat-pr-merge";
const HEAD_REF = "refs/heads/feat/pr-merge";
const BASE_REF = "refs/heads/main";
const REMOTE_URL = "https://github.com/example-org/example-repo.git";
const NOW = "2026-12-10T12:00:00.000Z";
const EXPIRES = "2026-12-10T15:00:00.000Z";
const MERGE_COMMIT = "d".repeat(40);
const OTHER_COMMIT = "c".repeat(40);

const canonical = (v) => Array.isArray(v)
  ? `[${v.map(canonical).join(",")}]`
  : v !== null && typeof v === "object"
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
    : JSON.stringify(v);

const sha256Hex = (v) => createHash("sha256").update(v).digest("hex");

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { publicPem, privateKey, publicKeySha256: sha256Hex(publicPem) };
}

function makeExternalKeyDir(t, key) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pme-keys-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const keyDir = join(base, "keys");
  const home = join(base, "home");
  mkdirSync(keyDir, { recursive: true });
  mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
  const encrypted = key.privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "fixture-passphrase" });
  writeFileSync(join(keyDir, "po-private.pem"), encrypted, { mode: 0o600 });
  writeFileSync(join(keyDir, "po-public.pem"), key.publicPem, { mode: 0o600 });
  writeFileSync(join(keyDir, "trust-policy.json"), JSON.stringify({ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256, humanName: "Fixture PO" }, null, 2));
  writeFileSync(join(home, ".agent-pipeline", "machine.json"), JSON.stringify({
    schema: "pipeline.machine-plane.v1",
    poKeyDirectory: keyDir,
    pushApprovalDefault: "signature",
    routing: null,
    language: null,
    session: null,
    usage: null,
    updatedAt: NOW,
  }));
  return { keyDir, home };
}

function makeOpensslStub(key) {
  return (cmd, args) => {
    const namesPoKey = Array.isArray(args) && args.some((a) => /po-private\.pem$/u.test(String(a)));
    if (cmd === "openssl" && namesPoKey && args[0] === "pkey" && args.includes("-pubout")) {
      return { status: 0, stdout: key.publicPem, stderr: "" };
    }
    if (cmd === "openssl" && namesPoKey && args[0] === "pkeyutl" && args.includes("-sign")) {
      const data = readFileSync(args[args.indexOf("-in") + 1]);
      writeFileSync(args[args.indexOf("-out") + 1], sign(null, data, key.privateKey));
      return { status: 0, stdout: "", stderr: "" };
    }
    return spawnSync(cmd, args, { encoding: "utf8" });
  };
}

function initRepo(t, { remoteUrl = REMOTE_URL, key = null, chatMode = false, securityGate = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "pme-repo-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "repo");
  mkdirSync(root, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "specs", FEATURE_ID), { recursive: true });
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat model\n");
  writeFileSync(join(root, "specs", FEATURE_ID, "prd.md"), "# PRD\n");
  writeFileSync(join(root, "specs", FEATURE_ID, "spec.md"), "# Spec\n");
  const manifest = {
    schema: "pipeline.manifest.v1",
    gates: securityGate ? { security: { mode: "blocking" } } : {},
  };
  writeFileSync(join(root, "project", "pipeline-manifest.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test" }, null, 2));
  const policy = {
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["push", "deploy", "publication"],
    waivedKinds: [],
    trustAnchors: key ? [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] : [],
  };
  writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify(policy, null, 2)}\n`);
  if (chatMode) {
    writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  human_approval: chat\n");
  }
  const prdSha = sha256Hex(readFileSync(join(root, "specs", FEATURE_ID, "prd.md")));
  const specSha = sha256Hex(readFileSync(join(root, "specs", FEATURE_ID, "spec.md")));
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0",
    planApproved: true,
    activeFeature: { id: FEATURE_ID, planPath: `specs/${FEATURE_ID}/prd.md`, phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256: prdSha, specSha256: specSha } },
  }, null, 2));
  git("add", ".");
  git("commit", "-qm", "init");
  git("remote", "add", "origin", remoteUrl);
  git("checkout", "-qb", "feat/pr-merge");
  writeFileSync(join(root, "feature.txt"), "feature work\n");
  git("add", "feature.txt");
  git("commit", "-qm", "feat: pr merge candidate");
  const commit = git("rev-parse", "HEAD");
  const tree = git("rev-parse", "HEAD^{tree}");
  const commonDir = realpathSync(resolve(root, git("rev-parse", "--git-common-dir")));
  const repoFingerprint = sha256Hex(git("remote", "get-url", "--push", "origin"));
  writeFileSync(join(root, "evidence", "verify-latest.json"), JSON.stringify({
    schema: "pipeline.verify-evidence.v0",
    exitCode: 0,
    commit,
    tree,
    mode: "push",
  }));
  if (securityGate) {
    writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({
      schema: "pipeline.security-evidence.v0",
      exitCode: 0,
      commit,
    }));
  }
  return { root, git, commit, tree, commonDir, repoFingerprint, prdSha, specSha };
}

function makeGreenGateDeps(overrides = {}) {
  return {
    now: () => NOW,
    checkIncompleteFeatureClose: () => null,
    checkEvidenceFreshness: (id) => ({ id, ok: true, message: `${id} fresh` }),
    isSecurityGateActive: () => false,
    requiresPublicationReview: () => false,
    checkCriticBoundVerify: () => ({ ok: true }),
    sealedMiniCloseStatus: () => null,
    ...overrides,
  };
}

function makePrPayload(commit, overrides = {}) {
  return {
    number: 42,
    state: "OPEN",
    isDraft: false,
    headRefName: "feat/pr-merge",
    headRefOid: commit,
    baseRefName: "main",
    isCrossRepository: false,
    headRepository: { name: "example-repo" },
    headRepositoryOwner: { login: "example-org" },
    url: "https://github.com/example-org/example-repo/pull/42",
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }],
    mergeCommit: null,
    mergedAt: null,
    ...overrides,
  };
}

function makeGhStub({ commit, prePr = {}, postPr = {}, mergeResult = { status: 0, stdout: "", stderr: "" }, deleteResult = { status: 0, stdout: "", stderr: "" } } = {}) {
  const calls = [];
  let merged = false;
  const ghSpawn = (cmd, args) => {
    calls.push({ cmd, args: [...args] });
    if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
      const payload = merged
        ? makePrPayload(commit, { state: "MERGED", mergeCommit: { oid: MERGE_COMMIT }, mergedAt: NOW, ...postPr })
        : makePrPayload(commit, prePr);
      return { status: 0, stdout: JSON.stringify(payload), stderr: "" };
    }
    if (cmd === "gh" && args[0] === "pr" && args[1] === "merge") {
      if (mergeResult.status === 0) merged = true;
      return mergeResult;
    }
    if (cmd === "gh" && args[0] === "api") {
      return deleteResult;
    }
    return { status: 1, stdout: "", stderr: `unexpected gh call: ${cmd} ${args.join(" ")}` };
  };
  const lsRemoteSpawn = (_cmd, args) => {
    const dest = args[args.length - 1];
    return { status: 0, stdout: `${MERGE_COMMIT}\t${dest}\n`, stderr: "" };
  };
  return { calls, ghSpawn, lsRemoteSpawn };
}

async function seedCombinedApproval({ repo, key = null, chatMode = false, mergeMethod = "squash", deleteRemoteBranch = false, withPrMerge = true }) {
  const { buildPrMergeBinding } = await import("../lib/pr-merge-core.mjs");
  const { writeCriticalApproval } = await import("../lib/critical-action-authorization.mjs");
  const { criticalActionSha256, criticalActionSubjectSha256 } = await import("../lib/critical-action-approval-request.mjs");
  const { createPoApprovalIntent } = await import("../lib/po-approval-proof.mjs");
  const tmPath = "project/push-threat-model.md";
  const threatModel = { path: tmPath, sha256: sha256Hex(readFileSync(join(repo.root, tmPath))) };
  const prMerge = withPrMerge
    ? buildPrMergeBinding({ baseRef: BASE_REF, headRef: HEAD_REF, mergeMethod, deleteRemoteBranch, repositoryFingerprint: repo.repoFingerprint })
    : undefined;
  let approval;
  if (chatMode) {
    approval = {
      approvedBy: "Fixture PO",
      approvedAt: NOW,
      forCommit: repo.commit,
      criticalProof: null,
      remote: "origin",
      destination: HEAD_REF,
      threatModel,
      ...(prMerge === undefined ? {} : { prMerge }),
      humanApproval: { kind: "push", mode: "chat-attributed-unattested", approvedBy: "Fixture PO" },
      criticalProofWaiver: { kind: "push", mode: "chat-attributed-unattested", source: "pipeline.user.yaml" },
    };
  } else {
    const candidate = { commit: repo.commit, tree: repo.tree };
    const subject = { sourceCommit: repo.commit, remote: "origin", destination: HEAD_REF, threatModel, ...(prMerge === undefined ? {} : { prMerge }) };
    const action = { kind: "push", subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate, subject }), expiresAt: EXPIRES };
    const intent = createPoApprovalIntent({
      kind: "critical-action",
      featureId: FEATURE_ID,
      planSha256: repo.prdSha,
      specSha256: repo.specSha,
      candidate,
      policyRevision: "critical-human-proof-v1",
      subjectSha256: criticalActionSha256(action),
      decision: "approved",
    });
    const proof = {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: intent.sha256,
      keyReference: "po-key-1",
      publicKey: key.publicPem,
      signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), key.privateKey).toString("base64"),
    };
    const proofSha256 = sha256Hex(canonical(proof));
    approval = {
      approvedBy: "Fixture PO",
      approvedAt: NOW,
      forCommit: repo.commit,
      criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof },
      remote: "origin",
      destination: HEAD_REF,
      threatModel,
      ...(prMerge === undefined ? {} : { prMerge }),
    };
  }
  const written = writeCriticalApproval({ gitCommonDir: repo.commonDir, kind: "push", approval, consumedAt: NOW });
  assert.equal(written.ok, true, JSON.stringify(written));
}

const cases = [
  {
    id: "PME01",
    name: "combined Ed25519 signature happy path merges PR, records readback, and emits result schema",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "squash", deleteRemoteBranch: false });
      const gh = makeGhStub({ commit: repo.commit });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn, readbackDeps: { lsRemoteSpawn: gh.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.schema, "pipeline.pr-merge-result.v1");
      assert.equal(res.status, "merged");
      assert.equal(res.prNumber, 42);
      assert.equal(res.headCommit, repo.commit);
      assert.equal(res.mergeCommit, MERGE_COMMIT);
      assert.equal(res.mergeMethod, "squash");
      assert.equal(res.remoteBranchDeleted, false);
      assert.equal(res.authMode, "combined-signature");
      assert.equal(res.readback?.status, "confirmed");
      assert.ok(typeof res.localSyncHint === "string" && res.localSyncHint.includes("git fetch origin"));
    },
  },
  {
    id: "PME02",
    name: "combined chat-mode happy path executes PR merge when chat approval with prMerge is recorded",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const repo = initRepo(t, { chatMode: true });
      await seedCombinedApproval({ repo, chatMode: true, mergeMethod: "rebase", deleteRemoteBranch: false });
      const gh = makeGhStub({ commit: repo.commit });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "rebase", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn, readbackDeps: { lsRemoteSpawn: gh.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.status, "merged");
      assert.equal(res.authMode, "combined-chat");
      assert.equal(res.mergeMethod, "rebase");
    },
  },
  {
    id: "PME03",
    name: "standalone prepare + po-human-approval sign-intent + execute happy path claims consumption marker and pins TOFU",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const { createPrMergeRequest } = await import("../lib/pr-merge-core.mjs");
      const { runHumanApproval } = await import("./po-human-approval.mjs");
      const key = keypair();
      const { keyDir, home } = makeExternalKeyDir(t, key);
      const repo = initRepo(t, { key });
      const gh = makeGhStub({ commit: repo.commit });

      const prep = exec.preparePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false, expiresAt: EXPIRES,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(prep.ok, true, JSON.stringify(prep));
      assert.equal(prep.schema, "pipeline.pr-merge-prepare.v1");
      assert.equal(prep.status, "awaiting-signature");
      assert.match(prep.requestPath, /^scratch\/pr-merge-request-[a-f0-9]{64}\.json$/u);
      assert.match(prep.proofPath, /^scratch\/pr-merge-proof-[a-f0-9]{64}\.json$/u);
      assert.equal(prep.signaturePurpose?.kind, "pr-merge");
      assert.ok(prep.signCommand?.text?.includes("sign-intent"));
      assert.equal(prep.awaitSignature?.proofPath, prep.proofPath);
      assert.equal(prep.awaitSignature?.actionKind, "pr-merge");
      assert.equal(prep.awaitSignature?.poNow?.includes("PR-MERGE SIGNATURE"), true);
      assert.equal(typeof prep.executeCommand?.text, "string");
      assert.equal(prep.executeCommand?.command?.includes(`--request ${prep.requestPath}`), true);
      assert.equal(prep.executeCommand?.command?.includes(`--proof ${prep.proofPath}`), true);
      const unwrappedExecText = prep.executeCommand.text.replace(/'\r?\nCMD=\$\{CMD\}'/gu, "").replace(/'\r?\n\$CMD \+= '/gu, "");
      assert.equal(unwrappedExecText.includes(`--request ${prep.requestPath}`), true);
      assert.equal(unwrappedExecText.includes(`--proof ${prep.proofPath}`), true);

      const origWrite = process.stdout.write;
      process.stdout.write = (chunk, ...rest) => { const cb = rest.find((x) => typeof x === "function"); if (cb) cb(); return true; };
      let signed;
      try {
        signed = runHumanApproval([
          "sign-intent", "--repo-root", repo.root, "--directory", keyDir, "--request", prep.requestPath,
        ], { isTTY: true, homedirFn: () => home, spawn: makeOpensslStub(key) });
      } finally {
        process.stdout.write = origWrite;
      }
      assert.equal(signed.ok, true);
      assert.equal(existsSync(join(repo.root, prep.proofPath)), true);

      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false,
        requestPath: prep.requestPath, proofPath: prep.proofPath,
      }, { ...makeGreenGateDeps(), machinePlaneDeps: { homedirFn: () => home }, ghSpawn: gh.ghSpawn, readbackDeps: { lsRemoteSpawn: gh.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.status, "merged");
      assert.equal(res.authMode, "standalone-signature");

      const proofObj = JSON.parse(readFileSync(join(repo.root, prep.proofPath), "utf8"));
      const proofSha = sha256Hex(canonical(proofObj));
      const consumedPath = join(repo.commonDir, "agent-pipeline", "critical-approvals", "consumed", `${proofSha}.json`);
      assert.equal(existsSync(consumedPath), true);
      assert.equal(lstatSync(consumedPath).mode & 0o777, 0o600);
      const consumed = JSON.parse(readFileSync(consumedPath, "utf8"));
      assert.equal(consumed.schema, "pipeline.critical-approval-consumption.v1");
      assert.equal(consumed.kind, "pr-merge");
      assert.equal(consumed.proofSha256, proofSha);

      // Anchor-less v1 policy triggers TOFU pin on first standalone execution
      const tofuRepo = initRepo(t, { key: null });
      writeFileSync(join(tofuRepo.root, "project", "critical-human-proof.json"), JSON.stringify({
        schema: "pipeline.critical-human-proof-policy.v1",
        requiredKinds: ["push", "deploy", "publication"],
      }, null, 2));
      tofuRepo.git("add", "project/critical-human-proof.json");
      tofuRepo.git("commit", "-qm", "v1 anchorless policy");
      const tofuHead = tofuRepo.git("rev-parse", "HEAD");
      const tofuTree = tofuRepo.git("rev-parse", "HEAD^{tree}");
      const tofuReq = createPrMergeRequest({
        featureId: FEATURE_ID, candidate: { commit: tofuHead, tree: tofuTree }, prNumber: 42,
        remote: "origin", repositoryFingerprint: tofuRepo.repoFingerprint, headRef: HEAD_REF, baseRef: BASE_REF,
        mergeMethod: "squash", deleteRemoteBranch: false, expiresAt: EXPIRES,
      });
      const tofuProof = {
        schema: "pipeline.po-approval-proof.v1", intentSha256: tofuReq.intentSha256, keyReference: "po-key-1",
        publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(tofuReq.intentSha256, "utf8"), key.privateKey).toString("base64"),
      };
      mkdirSync(join(tofuRepo.root, "scratch"), { recursive: true });
      const tofuReqPath = `scratch/pr-merge-request-${tofuReq.intentSha256}.json`;
      const tofuProofPath = `scratch/pr-merge-proof-${tofuReq.intentSha256}.json`;
      writeFileSync(join(tofuRepo.root, tofuReqPath), JSON.stringify(tofuReq, null, 2));
      writeFileSync(join(tofuRepo.root, tofuProofPath), JSON.stringify(tofuProof, null, 2));
      const ghTofu = makeGhStub({ commit: tofuHead });
      const tofuRes = await exec.executePrMerge({
        root: tofuRepo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false,
        requestPath: tofuReqPath, proofPath: tofuProofPath,
      }, { ...makeGreenGateDeps(), machinePlaneDeps: { homedirFn: () => home }, ghSpawn: ghTofu.ghSpawn, readbackDeps: { lsRemoteSpawn: ghTofu.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(tofuRes.ok, true, JSON.stringify(tofuRes));
      const pinnedPolicy = JSON.parse(readFileSync(join(tofuRepo.root, "project", "critical-human-proof.json"), "utf8"));
      assert.equal(pinnedPolicy.trustAnchors?.[0]?.publicKeySha256, key.publicKeySha256);
    },
  },
  {
    id: "PME04",
    name: "standalone replay is refused with PR-MERGE-PROOF-REPLAY before executing gh pr merge",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const { createPrMergeRequest } = await import("../lib/pr-merge-core.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      const req = createPrMergeRequest({
        featureId: FEATURE_ID, candidate: { commit: repo.commit, tree: repo.tree }, prNumber: 42,
        remote: "origin", repositoryFingerprint: repo.repoFingerprint, headRef: HEAD_REF, baseRef: BASE_REF,
        mergeMethod: "merge", deleteRemoteBranch: false, expiresAt: EXPIRES,
      });
      const proof = {
        schema: "pipeline.po-approval-proof.v1", intentSha256: req.intentSha256, keyReference: "po-key-1",
        publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(req.intentSha256, "utf8"), key.privateKey).toString("base64"),
      };
      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      const reqPath = `scratch/pr-merge-request-${req.intentSha256}.json`;
      const proofPath = `scratch/pr-merge-proof-${req.intentSha256}.json`;
      writeFileSync(join(repo.root, reqPath), JSON.stringify(req, null, 2));
      writeFileSync(join(repo.root, proofPath), JSON.stringify(proof, null, 2));

      const gh1 = makeGhStub({ commit: repo.commit });
      const first = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, requestPath: reqPath, proofPath,
      }, { ...makeGreenGateDeps(), ghSpawn: gh1.ghSpawn, readbackDeps: { lsRemoteSpawn: gh1.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(first.ok, true);

      const gh2 = makeGhStub({ commit: repo.commit });
      const replay = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, requestPath: reqPath, proofPath,
      }, { ...makeGreenGateDeps(), ghSpawn: gh2.ghSpawn, readbackDeps: { lsRemoteSpawn: gh2.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(replay.ok, false);
      assert.equal(replay.code, "PR-MERGE-PROOF-REPLAY");
      assert.equal(gh2.calls.some((c) => c.args[0] === "pr" && c.args[1] === "merge"), false);
    },
  },
  {
    id: "PME05",
    name: "plain push approval without prMerge binding is refused with PR-MERGE-NOT-AUTHORIZED",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, withPrMerge: false });
      const gh = makeGhStub({ commit: repo.commit });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(res.ok, false);
      assert.equal(res.code, "PR-MERGE-NOT-AUTHORIZED");
      assert.equal(gh.calls.length, 0);
    },
  },
  {
    id: "PME06",
    name: "binding mismatch is refused with PR-MERGE-BINDING-MISMATCH on both combined and standalone routes",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const { createPrMergeRequest } = await import("../lib/pr-merge-core.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "squash", deleteRemoteBranch: false });
      const gh = makeGhStub({ commit: repo.commit });

      const combinedMismatch = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "rebase", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(combinedMismatch.ok, false);
      assert.equal(combinedMismatch.code, "PR-MERGE-BINDING-MISMATCH");

      const req = createPrMergeRequest({
        featureId: FEATURE_ID, candidate: { commit: repo.commit, tree: repo.tree }, prNumber: 42,
        remote: "origin", repositoryFingerprint: repo.repoFingerprint, headRef: HEAD_REF, baseRef: BASE_REF,
        mergeMethod: "squash", deleteRemoteBranch: false, expiresAt: EXPIRES,
      });
      const proof = {
        schema: "pipeline.po-approval-proof.v1", intentSha256: req.intentSha256, keyReference: "po-key-1",
        publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(req.intentSha256, "utf8"), key.privateKey).toString("base64"),
      };
      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      const reqPath = `scratch/pr-merge-request-${req.intentSha256}.json`;
      const proofPath = `scratch/pr-merge-proof-${req.intentSha256}.json`;
      writeFileSync(join(repo.root, reqPath), JSON.stringify(req, null, 2));
      writeFileSync(join(repo.root, proofPath), JSON.stringify(proof, null, 2));

      const standaloneMismatch = await exec.executePrMerge({
        root: repo.root, prNumber: 99, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false, requestPath: reqPath, proofPath,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(standaloneMismatch.ok, false);
      assert.equal(standaloneMismatch.code, "PR-MERGE-BINDING-MISMATCH");
      assert.equal(gh.calls.length, 0);
    },
  },
  {
    id: "PME07",
    name: "PR head commit mismatch is refused with PR-MERGE-HEAD-COMMIT-MISMATCH",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });
      const gh = makeGhStub({ commit: repo.commit, prePr: { headRefOid: OTHER_COMMIT } });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(res.ok, false);
      assert.equal(res.code, "PR-MERGE-HEAD-COMMIT-MISMATCH");
      assert.equal(gh.calls.some((c) => c.args[1] === "merge"), false);
    },
  },
  {
    id: "PME08",
    name: "PR base ref mismatch is refused with PR-MERGE-BASE-REF-MISMATCH",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });
      const gh = makeGhStub({ commit: repo.commit, prePr: { baseRefName: "develop" } });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(res.ok, false);
      assert.equal(res.code, "PR-MERGE-BASE-REF-MISMATCH");
    },
  },
  {
    id: "PME09",
    name: "fork PR is refused with PR-MERGE-FORK-REFUSED and non-GitHub remote is refused with PR-MERGE-REMOTE-NOT-GITHUB",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });
      const gh = makeGhStub({ commit: repo.commit, prePr: { isCrossRepository: true } });
      const forkRes = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(forkRes.ok, false);
      assert.equal(forkRes.code, "PR-MERGE-FORK-REFUSED");

      const localRepo = initRepo(t, { key, remoteUrl: "/tmp/local-bare.git" });
      const nonGh = await exec.executePrMerge({
        root: localRepo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(nonGh.ok, false);
      assert.equal(nonGh.code, "PR-MERGE-REMOTE-NOT-GITHUB");
    },
  },
  {
    id: "PME10",
    name: "draft PR is refused with PR-MERGE-DRAFT and closed PR is refused with PR-MERGE-NOT-OPEN",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });

      const draft = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: makeGhStub({ commit: repo.commit, prePr: { isDraft: true } }).ghSpawn });
      assert.equal(draft.ok, false);
      assert.equal(draft.code, "PR-MERGE-DRAFT");

      const closed = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: makeGhStub({ commit: repo.commit, prePr: { state: "CLOSED" } }).ghSpawn });
      assert.equal(closed.ok, false);
      assert.equal(closed.code, "PR-MERGE-NOT-OPEN");
    },
  },
  {
    id: "PME11",
    name: "conflict, checks-pending, checks-failed and policy-blocked PR states are refused with exact typed codes",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });

      const casesPre = [
        [{ mergeable: "CONFLICTING" }, "PR-MERGE-CONFLICT"],
        [{ statusCheckRollup: [{ __typename: "CheckRun", status: "IN_PROGRESS", conclusion: null }] }, "PR-MERGE-CHECKS-PENDING"],
        [{ statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" }] }, "PR-MERGE-CHECKS-FAILED"],
        [{ mergeStateStatus: "BLOCKED" }, "PR-MERGE-POLICY-BLOCKED"],
      ];
      for (const [prePr, expectedCode] of casesPre) {
        const res = await exec.executePrMerge({
          root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
        }, { ...makeGreenGateDeps(), ghSpawn: makeGhStub({ commit: repo.commit, prePr }).ghSpawn });
        assert.equal(res.ok, false);
        assert.equal(res.code, expectedCode);
        if (expectedCode === "PR-MERGE-CHECKS-PENDING") assert.equal(res.retryable, true);
      }
    },
  },
  {
    id: "PME12",
    name: "publication gates and standalone expiry/symlink checks fail closed in strict order before authorization/merge",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const { createPrMergeRequest } = await import("../lib/pr-merge-core.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge" });
      const gh = makeGhStub({ commit: repo.commit });

      const incomplete = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps({ checkIncompleteFeatureClose: () => ({ ok: false, code: "PUSH-FEATURE-CLOSE-INCOMPLETE", message: "stuck" }) }), ghSpawn: gh.ghSpawn });
      assert.equal(incomplete.ok, false);
      assert.equal(incomplete.code, "PUSH-FEATURE-CLOSE-INCOMPLETE");

      const staleVerify = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps({ checkEvidenceFreshness: (id) => ({ id, ok: false, code: "STALE_COMMIT", message: "stale" }) }), ghSpawn: gh.ghSpawn });
      assert.equal(staleVerify.ok, false);
      assert.equal(staleVerify.code, "PR-MERGE-VERIFY-NOT-GREEN");

      const staleSec = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps({ isSecurityGateActive: () => true, checkEvidenceFreshness: (id) => (id === "verify-evidence" ? { id, ok: true } : { id, ok: false, code: "MISSING", message: "missing sec" }) }), ghSpawn: gh.ghSpawn });
      assert.equal(staleSec.ok, false);
      assert.equal(staleSec.code, "PR-MERGE-SECURITY-NOT-GREEN");

      const missingCritic = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps({ requiresPublicationReview: () => true, checkCriticBoundVerify: () => ({ ok: false, code: "CBV-MISSING" }), sealedMiniCloseStatus: () => null }), ghSpawn: gh.ghSpawn });
      assert.equal(missingCritic.ok, false);
      assert.equal(missingCritic.code, "PR-MERGE-CRITIC-NOT-BOUND");

      // Expired standalone request and symlinked scratch file refusal
      const req = createPrMergeRequest({
        featureId: FEATURE_ID, candidate: { commit: repo.commit, tree: repo.tree }, prNumber: 42,
        remote: "origin", repositoryFingerprint: repo.repoFingerprint, headRef: HEAD_REF, baseRef: BASE_REF,
        mergeMethod: "merge", deleteRemoteBranch: false, expiresAt: "2026-12-10T11:00:00.000Z",
      });
      const proof = {
        schema: "pipeline.po-approval-proof.v1", intentSha256: req.intentSha256, keyReference: "po-key-1",
        publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(req.intentSha256, "utf8"), key.privateKey).toString("base64"),
      };
      mkdirSync(join(repo.root, "scratch"), { recursive: true });
      const reqPath = `scratch/pr-merge-request-${req.intentSha256}.json`;
      const proofPath = `scratch/pr-merge-proof-${req.intentSha256}.json`;
      writeFileSync(join(repo.root, reqPath), JSON.stringify(req, null, 2));
      writeFileSync(join(repo.root, proofPath), JSON.stringify(proof, null, 2));
      const expired = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, requestPath: reqPath, proofPath,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(expired.ok, false);
      assert.equal(expired.code, "PR-MERGE-PROOF-EXPIRED");

      const symReq = "scratch/pr-merge-request-sym.json";
      symlinkSync(join(repo.root, reqPath), join(repo.root, symReq));
      const symRes = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, requestPath: symReq, proofPath,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn });
      assert.equal(symRes.ok, false);
      assert.equal(symRes.code, "PR-MERGE-SCRATCH-PATH-INVALID");
      assert.equal(gh.calls.length, 0);

      const redRepo = initRepo(t, { key });
      const redPrep = exec.preparePrMerge({
        root: redRepo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: false, expiresAt: EXPIRES,
      }, { ...makeGreenGateDeps({ checkEvidenceFreshness: (id) => ({ id, ok: false, code: "STALE_COMMIT", message: "stale" }) }), ghSpawn: makeGhStub({ commit: redRepo.commit }).ghSpawn });
      assert.equal(redPrep.ok, false);
      assert.equal(redPrep.code, "PR-MERGE-VERIFY-NOT-GREEN");
      assert.equal(existsSync(join(redRepo.root, "scratch")), false);
    },
  },
  {
    id: "PME13",
    name: "idempotent already-merged path skips gh pr merge and records readback",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "squash" });
      const gh = makeGhStub({
        commit: repo.commit,
        prePr: { state: "MERGED", mergeCommit: { oid: MERGE_COMMIT }, mergedAt: NOW },
      });
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: false,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn, readbackDeps: { lsRemoteSpawn: gh.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.status, "already-merged");
      assert.equal(res.mergeCommit, MERGE_COMMIT);
      assert.equal(gh.calls.some((c) => c.args[0] === "pr" && c.args[1] === "merge"), false);
      assert.equal(res.readback?.status, "confirmed");
    },
  },
  {
    id: "PME14",
    name: "remote-only branch deletion treats HTTP 422 Reference does not exist as deleted and other errors as non-fatal warning",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "merge", deleteRemoteBranch: true });

      const gh422 = makeGhStub({
        commit: repo.commit,
        deleteResult: { status: 1, stdout: "", stderr: "gh: Reference does not exist (HTTP 422)" },
      });
      const ok422 = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: true,
      }, { ...makeGreenGateDeps(), ghSpawn: gh422.ghSpawn, readbackDeps: { lsRemoteSpawn: gh422.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(ok422.ok, true, JSON.stringify(ok422));
      assert.equal(ok422.remoteBranchDeleted, true);
      assert.equal(gh422.calls.some((c) => c.args[0] === "api" && c.args[1] === "-X" && c.args[2] === "DELETE"), true);

      const gh500 = makeGhStub({
        commit: repo.commit,
        deleteResult: { status: 1, stdout: "", stderr: "HTTP 500 Internal Server Error" },
      });
      const warn500 = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "merge", deleteRemoteBranch: true,
      }, { ...makeGreenGateDeps(), ghSpawn: gh500.ghSpawn, readbackDeps: { lsRemoteSpawn: gh500.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(warn500.ok, true, JSON.stringify(warn500));
      assert.equal(warn500.remoteBranchDeleted, false);
      assert.equal(Array.isArray(warn500.warnings) && warn500.warnings.length > 0, true);
    },
  },
  {
    id: "PME15",
    name: "subprocess hygiene: zero local git checkout/switch/pull calls and exact --match-head-commit argv without forbidden flags",
    run: async (t) => {
      const exec = await import("./pr-merge-executor.mjs");
      const { spawnSyncClosed } = await import("../lib/sync-process.mjs");
      const key = keypair();
      const repo = initRepo(t, { key });
      await seedCombinedApproval({ repo, key, mergeMethod: "squash", deleteRemoteBranch: true });
      const gh = makeGhStub({ commit: repo.commit });
      const gitCalls = [];
      const gitSpawn = (cmd, args, opts) => {
        gitCalls.push({ cmd, args: [...args] });
        return spawnSyncClosed(cmd, args, opts);
      };
      const res = await exec.executePrMerge({
        root: repo.root, prNumber: 42, remote: "origin", headRef: HEAD_REF, baseRef: BASE_REF, mergeMethod: "squash", deleteRemoteBranch: true,
      }, { ...makeGreenGateDeps(), ghSpawn: gh.ghSpawn, gitSpawn, readbackDeps: { lsRemoteSpawn: gh.lsRemoteSpawn, readPushTransport: false, now: () => new Date(NOW) } });
      assert.equal(res.ok, true, JSON.stringify(res));
      for (const call of gitCalls) {
        assert.equal(call.args.some((a) => a === "checkout" || a === "switch" || a === "pull"), false, `forbidden git op: ${call.args.join(" ")}`);
      }
      const mergeCall = gh.calls.find((c) => c.args[0] === "pr" && c.args[1] === "merge");
      assert.ok(mergeCall);
      assert.deepEqual(mergeCall.args, ["pr", "merge", "42", "--squash", "--match-head-commit", repo.commit]);
      for (const forbidden of ["--delete-branch", "--admin", "--auto"]) {
        assert.equal(mergeCall.args.includes(forbidden), false);
      }
    },
  },
  {
    id: "PME16",
    name: "CLI --help and -h exit 0 in empty dir with zero side effects and invalid args exit 2",
    run: async (t) => {
      const empty = realpathSync(mkdtempSync(join(tmpdir(), "pme-help-")));
      t.after(() => rmSync(empty, { recursive: true, force: true }));
      for (const flag of ["--help", "-h"]) {
        const res = spawnSync(process.execPath, [EXECUTOR_PATH, flag], { cwd: empty, encoding: "utf8" });
        assert.equal(res.status, 0, `${flag} stderr: ${res.stderr}`);
        assert.match(res.stdout, /pr-merge-executor\.mjs/u);
        assert.match(res.stdout, /prepare/u);
        assert.match(res.stdout, /execute/u);
      }
      const badPair = spawnSync(process.execPath, [
        EXECUTOR_PATH, "execute", "--root", empty, "--pr", "1", "--remote", "origin",
        "--head-ref", HEAD_REF, "--base-ref", BASE_REF, "--merge-method", "merge", "--request", "scratch/r.json",
      ], { cwd: empty, encoding: "utf8" });
      assert.equal(badPair.status, 2);
      const badMethod = spawnSync(process.execPath, [
        EXECUTOR_PATH, "execute", "--root", empty, "--pr", "1", "--remote", "origin",
        "--head-ref", HEAD_REF, "--base-ref", BASE_REF, "--merge-method", "fast-forward",
      ], { cwd: empty, encoding: "utf8" });
      assert.equal(badMethod.status, 2);
    },
  },
];

registerTestCaseCompletion({ cases, fd: 3, maxBytes: 65536 });
