#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Closed ADR-0131 GitHub PR-merge executor (`prepare` and `execute`).
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { PR_MERGE_PURPOSE_KIND } from "../lib/critical-action-approval-card.mjs";
import { CRITICAL_APPROVAL_CONSUMPTION_SCHEMA, authorizeRecordedPrMerge, defaultSignatureExpiresAt, isCriticalProofConsumedPrivately } from "../lib/critical-action-authorization.mjs";
import { canonical, criticalActionAuthority, localOperatorAnchorFor, trustAnchorsFor } from "../lib/critical-action-authorization-read.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V3, readCriticalHumanProofPolicy, verifyAgainstTrustAnchors } from "../lib/critical-human-proof-policy.mjs";
import { renderPoTerminalCommand } from "../lib/copy-safe-command.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { fsyncDirectoryDurable } from "../lib/fs-durability.mjs";
import { assertUnlinkedRegularFileOrAbsent, signaturePurposeForRepo } from "../lib/po-human-approval-core.mjs";
import { PR_MERGE_KIND, PR_MERGE_METHODS, PR_MERGE_RESULT_SCHEMA, buildPrMergeArgv, buildRemoteBranchDeleteApiArgv, classifyPrReadiness, createPrMergeRequest, parseGitHubRepoCoordinates, validatePrMergeRequest } from "../lib/pr-merge-core.mjs";
import { recordPrMergeReadback } from "../lib/publication-readback-core.mjs";
import { requiresPublicationReview, sealedMiniCloseStatus } from "../lib/publication-review-requirement.mjs";
import { rebuildRunAuditManifestsAfterPush, resolveAuditStore } from "../lib/run-audit-manifest.mjs";
import { resolveSecurityRemoteIdentity } from "../lib/security-remote-identity.mjs";
import { awaitSignatureFields } from "../lib/signed-proof-wait.mjs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { checkCurrentCriticBoundVerify } from "./check-critic-bound-verify.mjs";
import { readState } from "./pipeline-state.mjs";
import { checkEvidenceFreshness, checkIncompleteFeatureClose, readCandidateSource } from "./push-prepare-cli-support.mjs";
import { isSecurityGateActive, resolveEvidenceProjectDir, resolveFeatureContext } from "./push-prepare.mjs";

export const PR_MERGE_PREPARE_SCHEMA = "pipeline.pr-merge-prepare.v1";

const REF_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const REMOTE_RE = /^[A-Za-z0-9._-]{1,80}$/u;
const OID_RE = /^[a-f0-9]{40,64}$/u;
const ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;
const PR_VIEW_FIELDS = "number,state,isDraft,headRefName,headRefOid,baseRefName,isCrossRepository,headRepository,headRepositoryOwner,url,mergeable,mergeStateStatus,statusCheckRollup,mergeCommit,mergedAt";
const POST_VIEW_FIELDS = "state,mergeCommit,mergedAt,baseRefName,headRefOid";
const MAX_SCRATCH_BYTES = 1_048_576;

export const USAGE = [
  "Usage:",
  "  pr-merge-executor.mjs prepare --root <dir> --pr <N> --remote <remote> --head-ref refs/heads/<branch> --base-ref refs/heads/<base> --merge-method merge|squash|rebase [--delete-remote-branch true|false] [--expires-at <iso>]",
  "  pr-merge-executor.mjs execute --root <dir> --pr <N> --remote <remote> --head-ref refs/heads/<branch> --base-ref refs/heads/<base> --merge-method merge|squash|rebase [--delete-remote-branch true|false] [--candidate <oid>] [--request <scratch/pr-merge-request-*.json> --proof <scratch/pr-merge-proof-*.json>] [--audit-store <dir>]",
].join("\n");

const fail = (code, reason, extra = {}) => ({ ok: false, code, reason, ...extra });
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

function resolveNowIso(nowInput) {
  const raw = typeof nowInput === "function" ? nowInput() : nowInput;
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === "string" && Number.isFinite(Date.parse(raw))) return new Date(Date.parse(raw)).toISOString();
  return new Date().toISOString();
}

function sameCheckoutRoot(gitTopLevel, physicalRoot, platform = process.platform) {
  if (typeof gitTopLevel !== "string" || typeof physicalRoot !== "string") return false;
  if (platform !== "win32") return posix.normalize(gitTopLevel) === posix.normalize(physicalRoot);
  const norm = (value) => win32.normalize(value).replace(/[\\/]+$/u, "").toLowerCase();
  return norm(gitTopLevel) === norm(physicalRoot);
}

function gitRun(root, args, deps = {}) { return (deps.gitSpawn ?? spawnSyncClosed)("git", ["-C", root, ...args], { encoding: "utf8", timeout: 15_000 }); }
function gitText(root, args, deps = {}) { const r = gitRun(root, args, deps); return !r.error && r.status === 0 && typeof r.stdout === "string" ? r.stdout.trim() : null; }
function ghRun(root, args, deps = {}, timeout = 30_000) { return (deps.ghSpawn ?? spawnSyncClosed)("gh", args, { cwd: root, encoding: "utf8", timeout }); }

function resolvePhysicalRepo(rootDir, deps = {}) {
  if (typeof rootDir !== "string" || !isAbsolute(rootDir)) return fail("PR-MERGE-ROOT-INVALID", "--root must be an absolute path to a physical git repository");
  try {
    const root = realpathSync(rootDir);
    if (!statSync(root).isDirectory()) return fail("PR-MERGE-ROOT-INVALID", "--root is not a directory");
    const top = gitText(root, ["rev-parse", "--show-toplevel"], deps);
    if (!top || !sameCheckoutRoot(realpathSync(top), root)) return fail("PR-MERGE-ROOT-INVALID", "--root must match git repository top-level");
    const commonRaw = gitText(root, ["rev-parse", "--git-common-dir"], deps);
    if (!commonRaw) return fail("PR-MERGE-GIT-UNAVAILABLE", "could not resolve git common directory");
    const gitCommonDir = realpathSync(resolve(root, commonRaw));
    const evidenceDir = deps.evidenceDir ?? resolveEvidenceProjectDir(root, { gitCommonDir: () => gitCommonDir });
    return { ok: true, root, gitCommonDir, evidenceDir };
  } catch { return fail("PR-MERGE-ROOT-INVALID", "repository root could not be resolved physically"); }
}

function resolveRemoteAndCoordinates(root, remote, deps = {}) {
  const identity = (deps.resolveSecurityRemoteIdentity ?? resolveSecurityRemoteIdentity)(root, remote, deps.gitSpawn ?? spawnSyncClosed);
  if (!identity.ok) return fail("PR-MERGE-REMOTE-IDENTITY-UNAVAILABLE", `remote "${remote}" identity unavailable (${identity.reason})`);
  const url = gitText(root, ["remote", "get-url", "--push", remote], deps) ?? gitText(root, ["remote", "get-url", remote], deps);
  const coords = parseGitHubRepoCoordinates(url);
  if (coords === null) return fail("PR-MERGE-REMOTE-NOT-GITHUB", `remote "${remote}" is not a valid GitHub repository URL`);
  return { ok: true, repositoryFingerprint: identity.repositorySha256, coords };
}

function resolveCandidate(root, candidateOid, deps = {}) {
  const target = candidateOid ?? "HEAD";
  const commit = gitText(root, ["rev-parse", "--verify", "--quiet", `${target}^{commit}`], deps);
  const tree = gitText(root, ["rev-parse", "--verify", "--quiet", `${target}^{tree}`], deps);
  if (!commit || !tree || !OID_RE.test(commit) || !OID_RE.test(tree) || commit === tree) return fail("PR-MERGE-CANDIDATE-INVALID", "candidate commit or tree could not be resolved");
  if (candidateOid !== undefined && candidateOid !== null && commit !== candidateOid) return fail("PR-MERGE-CANDIDATE-INVALID", "resolved commit does not match --candidate");
  return { ok: true, candidate: { commit, tree } };
}

function resolvePrFeatureId(root, candidate, deps = {}) {
  const readStateFn = deps.readState ?? readState;
  const ctx = resolveFeatureContext(root, { ...deps, readState: readStateFn });
  if (ctx.ok && ID_RE.test(ctx.featureId ?? "")) return { ok: true, featureId: ctx.featureId };
  const st = readStateFn(root);
  if (st?.status === "ok") {
    const activeId = st.state?.activeFeature?.id;
    if (ID_RE.test(activeId ?? "")) return { ok: true, featureId: activeId };
    const closed = criticalActionAuthority({ state: st.state, kind: "push", candidate, projectDir: root });
    if (closed?.source === "closed" && ID_RE.test(closed.featureId ?? "")) return { ok: true, featureId: closed.featureId };
  }
  return fail("PR-MERGE-FEATURE-UNAVAILABLE", "no active or qualifying closed feature id found in pipeline state");
}

function fetchPrView(root, prNumber, fields, deps = {}) {
  const res = ghRun(root, ["pr", "view", String(prNumber), "--json", fields], deps);
  if (res.error || res.status !== 0 || typeof res.stdout !== "string" || res.stdout.trim() === "") {
    return fail("PR-MERGE-GH-UNAVAILABLE", `gh pr view #${prNumber} failed: ${String(res.stderr ?? res.error?.message ?? "").trim()}`);
  }
  try { return { ok: true, pr: JSON.parse(res.stdout) }; }
  catch { return fail("PR-MERGE-PR-INVALID", `gh pr view #${prNumber} returned malformed JSON`); }
}

function readScratchRegularJson(root, rawPath, label) {
  if (typeof rawPath !== "string" || rawPath.trim() === "") return fail("PR-MERGE-SCRATCH-PATH-INVALID", `${label} path must be non-empty`);
  let scratchReal;
  try {
    const sStat = lstatSync(join(root, "scratch"));
    if (!sStat.isDirectory() || sStat.isSymbolicLink()) return fail("PR-MERGE-SCRATCH-PATH-INVALID", "scratch/ must be a physical directory");
    scratchReal = realpathSync(join(root, "scratch"));
  } catch { return fail("PR-MERGE-SCRATCH-PATH-INVALID", "scratch/ directory does not exist"); }
  const target = isAbsolute(rawPath) ? resolve(rawPath) : resolve(root, rawPath);
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 1 || stat.size > MAX_SCRATCH_BYTES) {
      return fail("PR-MERGE-SCRATCH-PATH-INVALID", `${label} must be a physical non-symlink regular file`);
    }
    const realTarget = realpathSync(target);
    const rel = relative(scratchReal, realTarget);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return fail("PR-MERGE-SCRATCH-PATH-INVALID", `${label} must reside inside scratch/`);
    return { ok: true, data: JSON.parse(readFileSync(realTarget, "utf8")) };
  } catch { return fail("PR-MERGE-SCRATCH-PATH-INVALID", `${label} could not be read as valid JSON inside scratch/`); }
}

function writeScratchRequestExclusive(root, relPath, record) {
  const scratchDir = join(root, "scratch");
  mkdirSync(scratchDir, { recursive: true, mode: 0o700 });
  const scratchInfo = lstatSync(scratchDir);
  if (!scratchInfo.isDirectory() || scratchInfo.isSymbolicLink() || !sameCheckoutRoot(realpathSync(scratchDir), join(root, "scratch"))) {
    return fail("PR-MERGE-SCRATCH-PATH-INVALID", "scratch/ must be a physical directory inside repository root");
  }
  const absPath = join(root, relPath);
  assertUnlinkedRegularFileOrAbsent(absPath, "scratch request must be an unlinked regular file inside scratch/");
  const body = `${JSON.stringify(record, null, 2)}\n`;
  try {
    writeFileSync(absPath, body, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error?.code === "EEXIST") {
      const existing = JSON.parse(readFileSync(absPath, "utf8"));
      if (canonical(existing) !== canonical(record)) {
        return fail("PR-MERGE-SCRATCH-CONFLICT", `${relPath} already exists with different content`);
      }
    } else {
      throw error;
    }
  }
  return { ok: true, absPath };
}

function pinTrustAnchorOnFirstUse(anchorDir, policy, kind, signer) {
  try {
    const path = resolve(anchorDir, CRITICAL_HUMAN_PROOF_POLICY_PATH);
    const fresh = readCriticalHumanProofPolicy(anchorDir);
    if (!fresh.ok || fresh.trustAnchors !== null || fresh.trustAnchor !== null) return;
    const doc = {
      schema: CRITICAL_HUMAN_PROOF_POLICY_V3,
      requiredKinds: Array.from(new Set([...policy.requiredKinds, kind])),
      waivedKinds: Array.from(policy.waivers, ([waivedKind, reason]) => ({ kind: waivedKind, reason })),
      trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.publicKeySha256 }],
    };
    const bytes = Buffer.from(`${JSON.stringify(doc, null, 2)}\n`, "utf8");
    const parent = dirname(path);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const tmp = join(parent, `.critical-human-proof-policy-${randomBytes(12).toString("hex")}.tmp`);
    const fd = openSync(tmp, "wx", 0o600);
    try {
      ftruncateSync(fd, 0);
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset, offset);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try { renameSync(tmp, path); } catch (err) { try { unlinkSync(tmp); } catch { /* cleanup */ } throw err; }
    try { fsyncDirectoryDurable(parent); } catch { /* best-effort */ }
  } catch { /* best-effort by design */ }
}

function checkPublicationGates(repo, candidate, deps = {}) {
  const { root, gitCommonDir, evidenceDir } = repo;
  const readStateFn = deps.readState ?? readState;
  const stateRead = readStateFn(root);
  const state = stateRead?.status === "ok" ? stateRead.state : null;

  const incomplete = (deps.checkIncompleteFeatureClose ?? checkIncompleteFeatureClose)(root, { commonDir: gitCommonDir, stateRead });
  if (incomplete !== null) return fail(incomplete.code ?? "PUSH-FEATURE-CLOSE-INCOMPLETE", incomplete.message ?? "feature close is incomplete");
  const freshness = deps.checkEvidenceFreshness ?? checkEvidenceFreshness;
  const verifyCheck = freshness("verify-evidence", VERIFY_EVIDENCE_DEFAULT_PATH, evidenceDir, candidate.commit, deps);
  if (!verifyCheck.ok) return fail("PR-MERGE-VERIFY-NOT-GREEN", verifyCheck.message ?? "verify evidence is not green", { detailCode: verifyCheck.code });
  if ((deps.isSecurityGateActive ?? isSecurityGateActive)(root, deps)) {
    const secCheck = freshness("security-evidence", "evidence/security-latest.json", evidenceDir, candidate.commit, deps);
    if (!secCheck.ok) return fail("PR-MERGE-SECURITY-NOT-GREEN", secCheck.message ?? "security evidence is not green", { detailCode: secCheck.code });
  }
  const readSource = deps.readCandidateSource ?? ((p) => readCandidateSource(root, candidate.commit, p));
  if ((deps.requiresPublicationReview ?? requiresPublicationReview)(state, { rootDir: root, readSource })) {
    const review = (deps.checkCriticBoundVerify ?? checkCurrentCriticBoundVerify)(root);
    if (review.ok !== true && (deps.sealedMiniCloseStatus ?? sealedMiniCloseStatus)({ commonDir: gitCommonDir, headCommit: candidate.commit, headTree: candidate.tree, repoDir: root }) === null) {
      return fail("PR-MERGE-CRITIC-NOT-BOUND", `independent Critic binding unavailable (${review.code ?? "unavailable"})`, { detailCode: review.code });
    }
  }
  return { ok: true, state };
}

function authorizeStandalone({ root, gitCommonDir, prNumber, remote, repositoryFingerprint, headRef, baseRef, mergeMethod, deleteRemoteBranch, candidate, requestPath, proofPath, nowIso, deps }) {
  const reqRead = readScratchRegularJson(root, requestPath, "--request");
  if (!reqRead.ok) return reqRead;
  const proofRead = readScratchRegularJson(root, proofPath, "--proof");
  if (!proofRead.ok) return proofRead;
  const request = reqRead.data, proof = proofRead.data;
  if (!validatePrMergeRequest(request)) return fail("PR-MERGE-REQUEST-INVALID", "PR-merge request failed canonical validation");
  if (request.prNumber !== prNumber || request.remote !== remote || request.repositoryFingerprint !== repositoryFingerprint
    || request.headRef !== headRef || request.baseRef !== baseRef || request.mergeMethod !== mergeMethod
    || request.deleteRemoteBranch !== deleteRemoteBranch || request.candidate.commit !== candidate.commit || request.candidate.tree !== candidate.tree) {
    return fail("PR-MERGE-BINDING-MISMATCH", "PR-merge request does not match execution parameters and candidate");
  }
  if (!(Date.parse(request.expiresAt) > Date.parse(nowIso))) return fail("PR-MERGE-PROOF-EXPIRED", "PR-merge approval request has expired");
  const trust = (deps.trustAnchorsFor ?? trustAnchorsFor)(root, "PR-MERGE");
  if (!trust.ok) return fail(trust.code, "critical-human-proof policy is invalid or unreadable");
  const localAnchor = (deps.localOperatorAnchorFor ?? localOperatorAnchorFor)(trust, deps.machinePlaneDeps ?? {});
  if (trust.pinOnSuccess && localAnchor === null) return fail("PR-MERGE-TRUST-ANCHOR-MISSING", "no registered local operator key available for trust-on-first-use");
  const verified = verifyAgainstTrustAnchors({ intent: { sha256: request.intentSha256 }, anchors: trust.anchors, proof });
  if (!verified.verified) {
    const code = verified.code === "PO-APPROVAL-TRUST-MISMATCH" ? "PR-MERGE-TRUST-MISMATCH" : verified.code === "PO-APPROVAL-PROOF-MISMATCH" ? "PR-MERGE-SIGNATURE-MISMATCH" : "PR-MERGE-PROOF-INVALID";
    return fail(code, `detached signature verification failed (${verified.code})`);
  }
  const proofSha256 = sha256Hex(canonical(proof));
  if (verified.proofSha256 !== proofSha256) return fail("PR-MERGE-PROOF-INVALID", "proof digest mismatch");
  if (trust.pinOnSuccess && localAnchor.publicKeySha256 !== verified.signer.publicKeySha256) return fail("PR-MERGE-TRUST-ANCHOR-MISSING", "signing key does not match local operator key anchor");
  if (isCriticalProofConsumedPrivately(gitCommonDir, proofSha256)) return fail("PR-MERGE-PROOF-REPLAY", "PR-merge proof has already been consumed");
  return { ok: true, authMode: "standalone-signature", proofSha256, trust, signer: verified.signer };
}

function claimStandaloneConsumption({ gitCommonDir, root, proofSha256, nowIso, trust, signer }) {
  const consumedDir = join(gitCommonDir, "agent-pipeline", "critical-approvals", "consumed");
  mkdirSync(consumedDir, { recursive: true, mode: 0o700 });
  const marker = { schema: CRITICAL_APPROVAL_CONSUMPTION_SCHEMA, proofSha256, kind: PR_MERGE_KIND, consumedAt: nowIso };
  try {
    writeFileSync(join(consumedDir, `${proofSha256}.json`), `${JSON.stringify(marker, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error?.code === "EEXIST") return fail("PR-MERGE-PROOF-REPLAY", "PR-merge proof has already been consumed");
    return fail("PR-MERGE-CONSUMPTION-WRITE-FAILED", `could not claim consumption marker: ${error?.message ?? error}`);
  }
  if (trust.pinOnSuccess) pinTrustAnchorOnFirstUse(root, trust.policy, PR_MERGE_KIND, signer);
  return { ok: true };
}

export function preparePrMerge(input, deps = {}) {
  const { root: rootDir, prNumber, remote, headRef, baseRef, mergeMethod, deleteRemoteBranch = false, expiresAt: rawExpiresAt } = input ?? {};
  const repo = resolvePhysicalRepo(rootDir, deps);
  if (!repo.ok) return repo;
  const remoteRes = resolveRemoteAndCoordinates(repo.root, remote, deps);
  if (!remoteRes.ok) return remoteRes;
  const candRes = resolveCandidate(repo.root, undefined, deps);
  if (!candRes.ok) return candRes;
  const gates = checkPublicationGates(repo, candRes.candidate, deps);
  if (!gates.ok) return gates;
  const nowIso = resolveNowIso(deps.now);
  const expiresAt = rawExpiresAt ?? defaultSignatureExpiresAt(nowIso);
  if (!Number.isFinite(Date.parse(expiresAt)) || new Date(Date.parse(expiresAt)).toISOString() !== expiresAt || Date.parse(expiresAt) <= Date.parse(nowIso)) {
    return fail("PR-MERGE-EXPIRES-INVALID", "--expires-at must be a valid future ISO-8601 UTC timestamp");
  }
  const view = fetchPrView(repo.root, prNumber, PR_VIEW_FIELDS, deps);
  if (!view.ok) return view;
  const readiness = classifyPrReadiness({
    pr: view.pr, expectedOwner: remoteRes.coords.owner, expectedRepo: remoteRes.coords.repo,
    expectedHeadBranch: headRef, expectedBaseBranch: baseRef, expectedHeadCommit: candRes.candidate.commit,
  });
  if (!readiness.ok) return fail(readiness.code, readiness.reason, readiness.retryable ? { retryable: true } : {});
  if (readiness.state === "already-merged") return fail("PR-MERGE-ALREADY-MERGED", "pull request is already merged");

  const feat = resolvePrFeatureId(repo.root, candRes.candidate, deps);
  if (!feat.ok) return feat;
  const request = createPrMergeRequest({
    featureId: feat.featureId, candidate: candRes.candidate, prNumber, remote,
    repositoryFingerprint: remoteRes.repositoryFingerprint, headRef, baseRef, mergeMethod, deleteRemoteBranch, expiresAt,
  });
  const requestPath = `scratch/pr-merge-request-${request.intentSha256}.json`;
  const proofPath = `scratch/pr-merge-proof-${request.intentSha256}.json`;
  const written = writeScratchRequestExclusive(repo.root, requestPath, request);
  if (!written.ok) return written;

  const { root } = repo;
  const signaturePurpose = signaturePurposeForRepo(root, PR_MERGE_PURPOSE_KIND);
  const poApproveScript = fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url));
  const signCommand = renderPoTerminalCommand({
    label: "PO approves PR merge",
    executable: "node",
    argv: [poApproveScript, "sign-intent", "--repo-root", root, "--request", written.absPath],
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.hostPlatform === undefined ? {} : { hostPlatform: deps.hostPlatform }),
  });
  const awaitSignature = awaitSignatureFields({
    root, proofPath, signCommand, actionKind: "pr-merge", expiresAt, purpose: signaturePurpose.text,
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.hostPlatform === undefined ? {} : { platform: deps.hostPlatform }),
  });
  const executeCommand = renderPoTerminalCommand({
    label: "agent pr merge",
    executable: process.execPath,
    argv: [
      fileURLToPath(import.meta.url), "execute",
      "--root", root,
      "--pr", String(prNumber),
      "--remote", remote,
      "--head-ref", headRef,
      "--base-ref", baseRef,
      "--merge-method", mergeMethod,
      "--delete-remote-branch", String(Boolean(deleteRemoteBranch)),
      "--request", requestPath,
      "--proof", proofPath,
    ],
    ...(deps.env === undefined ? {} : { env: deps.env }),
    ...(deps.hostPlatform === undefined ? {} : { hostPlatform: deps.hostPlatform }),
  });
  return {
    ok: true, schema: PR_MERGE_PREPARE_SCHEMA, status: "awaiting-signature",
    prNumber, remote, headRef, baseRef, mergeMethod, deleteRemoteBranch,
    candidate: candRes.candidate, repositoryFingerprint: remoteRes.repositoryFingerprint, expiresAt,
    requestPath, proofPath, intentSha256: request.intentSha256, signaturePurpose, signCommand, awaitSignature, executeCommand,
  };
}

export async function executePrMerge(input, deps = {}) {
  const { root: rootDir, prNumber, remote, headRef, baseRef, mergeMethod, deleteRemoteBranch = false, candidate: candidateOid, requestPath, proofPath, auditStore } = input ?? {};
  const repo = resolvePhysicalRepo(rootDir, deps);
  if (!repo.ok) return repo;
  const remoteRes = resolveRemoteAndCoordinates(repo.root, remote, deps);
  if (!remoteRes.ok) return remoteRes;
  const candRes = resolveCandidate(repo.root, candidateOid, deps);
  if (!candRes.ok) return candRes;
  const gates = checkPublicationGates(repo, candRes.candidate, deps);
  if (!gates.ok) return gates;

  const nowIso = resolveNowIso(deps.now);
  const hasReq = requestPath !== undefined && requestPath !== null;
  const hasProof = proofPath !== undefined && proofPath !== null;
  if (hasReq !== hasProof) {
    return fail("PR-MERGE-AUTH-ARGS-INVALID", "--request and --proof must both be provided together");
  }
  let standalone = null;
  let authMode;
  if (hasReq) {
    standalone = authorizeStandalone({
      root: repo.root, gitCommonDir: repo.gitCommonDir, prNumber, remote, repositoryFingerprint: remoteRes.repositoryFingerprint,
      headRef, baseRef, mergeMethod, deleteRemoteBranch, candidate: candRes.candidate, requestPath, proofPath, nowIso, deps,
    });
    if (!standalone.ok) return standalone;
    authMode = standalone.authMode;
  } else {
    const auth = authorizeRecordedPrMerge({
      projectDir: repo.root, anchorDir: repo.root, state: gates.state ?? {}, candidate: candRes.candidate, remote,
      headRef, baseRef, mergeMethod, deleteRemoteBranch, repositoryFingerprint: remoteRes.repositoryFingerprint,
      now: nowIso, machinePlaneDeps: deps.machinePlaneDeps ?? {},
    });
    if (!auth.authorized) return fail(auth.code, `PR merge authorization failed (${auth.code})`);
    authMode = auth.code === "PUSH-PROOF-WAIVED" ? "combined-chat" : "combined-signature";
  }

  const preView = fetchPrView(repo.root, prNumber, PR_VIEW_FIELDS, deps);
  if (!preView.ok) return preView;
  const readiness = classifyPrReadiness({
    pr: preView.pr, expectedOwner: remoteRes.coords.owner, expectedRepo: remoteRes.coords.repo,
    expectedHeadBranch: headRef, expectedBaseBranch: baseRef, expectedHeadCommit: candRes.candidate.commit,
  });
  if (!readiness.ok) return fail(readiness.code, readiness.reason, readiness.retryable ? { retryable: true } : {});

  let mergeCommitOid = readiness.state === "already-merged" ? readiness.mergeCommit : null;
  let mergedAt = readiness.state === "already-merged" ? readiness.mergedAt : null;
  if (readiness.state === "ready") {
    if (standalone !== null) {
      const claimed = claimStandaloneConsumption({
        gitCommonDir: repo.gitCommonDir, root: repo.root, proofSha256: standalone.proofSha256,
        nowIso, trust: standalone.trust, signer: standalone.signer,
      });
      if (!claimed.ok) return claimed;
    }
    const mergeArgv = buildPrMergeArgv({ prNumber, mergeMethod, headCommit: candRes.candidate.commit });
    const mergeRun = ghRun(repo.root, mergeArgv, deps, 60_000);
    if (mergeRun.error || mergeRun.status !== 0) {
      return fail("PR-MERGE-GH-MERGE-FAILED", `gh pr merge failed: ${String(mergeRun.stderr ?? mergeRun.error?.message ?? "").trim().slice(0, 400)}`);
    }
  }

  const warnings = [];
  let remoteBranchDeleted = false;
  if (deleteRemoteBranch === true) {
    const delArgv = buildRemoteBranchDeleteApiArgv({ owner: remoteRes.coords.owner, repo: remoteRes.coords.repo, headBranch: headRef });
    const delRun = ghRun(repo.root, delArgv, deps, 30_000);
    const delText = `${String(delRun.stderr ?? "")}\n${String(delRun.stdout ?? "")}`;
    if (!delRun.error && delRun.status === 0) {
      remoteBranchDeleted = true;
    } else if (/\b422\b|Reference does not exist/iu.test(delText)) {
      remoteBranchDeleted = true;
    } else {
      warnings.push(`remote branch deletion failed (non-fatal): ${delText.trim().slice(0, 240)}`);
    }
  }

  if (readiness.state === "ready" || !OID_RE.test(mergeCommitOid ?? "")) {
    const postView = fetchPrView(repo.root, prNumber, POST_VIEW_FIELDS, deps);
    if (!postView.ok) return postView;
    mergeCommitOid = typeof postView.pr?.mergeCommit === "string" ? postView.pr.mergeCommit : postView.pr?.mergeCommit?.oid ?? null;
    mergedAt = postView.pr?.mergedAt ?? mergedAt ?? null;
    if (postView.pr?.state !== "MERGED" || !OID_RE.test(mergeCommitOid ?? "")) {
      return fail("PR-MERGE-POST-VIEW-INVALID", "post-merge gh pr view did not confirm MERGED state and mergeCommit.oid");
    }
  }

  const readback = (deps.recordPrMergeReadback ?? recordPrMergeReadback)({
    root: repo.root, remote, headRef, baseRef, headCommit: candRes.candidate.commit, mergeCommit: mergeCommitOid,
    prNumber, mergeMethod, remoteBranchDeleted, mergedAt, targetSha256: remoteRes.repositoryFingerprint,
  }, deps.readbackDeps ?? {});
  if (readback.exitCode !== 0) {
    return fail(readback.result?.code ?? "PR-MERGE-READBACK-FAILED", readback.result?.reason ?? "PR merge readback failed", { readback: readback.result });
  }

  let runAuditManifest = null;
  try {
    const resolved = (deps.resolveAuditStore ?? resolveAuditStore)({ flag: auditStore ?? null, dependencies: deps.machinePlaneDeps ?? {} });
    const storeConfigured = resolved.source !== "none" || resolved.openItem !== undefined;
    const rebuilt = (deps.rebuildRunAuditManifestsAfterPush ?? rebuildRunAuditManifestsAfterPush)({
      root: repo.root,
      publication: { commit: candRes.candidate.commit, status: "confirmed", recordedAt: readback.result.record.recordedAt },
      store: resolved.store,
      storeConfigured,
    });
    if (rebuilt.status !== "no-run-manifest") runAuditManifest = rebuilt;
  } catch { /* best-effort */ }

  const baseShort = baseRef.slice("refs/heads/".length);
  return {
    ok: true,
    schema: PR_MERGE_RESULT_SCHEMA,
    status: readiness.state === "already-merged" ? "already-merged" : "merged",
    prNumber, headRef, baseRef, headCommit: candRes.candidate.commit, mergeCommit: mergeCommitOid,
    mergeMethod, remoteBranchDeleted, authMode, readback: readback.result,
    ...(runAuditManifest === null ? {} : { runAuditManifest }),
    ...(warnings.length === 0 ? {} : { warnings }),
    localSyncHint: `Run \`git fetch ${remote}\` and fast-forward or rebase your local ${baseShort} branch when ready (no local checkout switch was performed).`,
  };
}

export function parsePrMergeExecutorArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) return { ok: false, error: USAGE };
  if (argv.includes("--help") || argv.includes("-h")) return { ok: true, help: true };
  const [subcommand, ...rest] = argv;
  if (subcommand !== "prepare" && subcommand !== "execute") return { ok: false, error: USAGE };
  const allowed = subcommand === "prepare"
    ? new Set(["--root", "--pr", "--remote", "--head-ref", "--base-ref", "--merge-method", "--delete-remote-branch", "--expires-at"])
    : new Set(["--root", "--pr", "--remote", "--head-ref", "--base-ref", "--merge-method", "--delete-remote-branch", "--candidate", "--request", "--proof", "--audit-store"]);
  const seen = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i], value = rest[i + 1];
    if (!allowed.has(flag) || typeof value !== "string" || value === "" || value.startsWith("--") || Object.hasOwn(seen, flag)) {
      return { ok: false, error: USAGE };
    }
    seen[flag] = value;
  }
  for (const req of ["--root", "--pr", "--remote", "--head-ref", "--base-ref", "--merge-method"]) {
    if (seen[req] === undefined) return { ok: false, error: `${req} is required\n${USAGE}` };
  }
  if (!/^[1-9][0-9]*$/u.test(seen["--pr"])) return { ok: false, error: "--pr must be a positive integer" };
  const prNumber = Number(seen["--pr"]);
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) return { ok: false, error: "--pr must be a safe positive integer" };
  if (!REMOTE_RE.test(seen["--remote"])) return { ok: false, error: "--remote is invalid" };
  if (!REF_RE.test(seen["--head-ref"]) || !REF_RE.test(seen["--base-ref"]) || seen["--head-ref"] === seen["--base-ref"]) {
    return { ok: false, error: "--head-ref and --base-ref must be distinct refs/heads/<branch> refs" };
  }
  if (!PR_MERGE_METHODS.includes(seen["--merge-method"])) {
    return { ok: false, error: `--merge-method must be one of: ${PR_MERGE_METHODS.join(", ")}` };
  }
  const delRaw = seen["--delete-remote-branch"] ?? "false";
  if (delRaw !== "true" && delRaw !== "false") return { ok: false, error: '--delete-remote-branch must be "true" or "false"' };
  if (seen["--candidate"] !== undefined && !OID_RE.test(seen["--candidate"])) return { ok: false, error: "--candidate must be a 40..64 hex oid" };
  if ((seen["--request"] !== undefined) !== (seen["--proof"] !== undefined)) {
    return { ok: false, error: "--request and --proof must be provided together" };
  }
  return {
    ok: true, subcommand, root: seen["--root"], prNumber, remote: seen["--remote"],
    headRef: seen["--head-ref"], baseRef: seen["--base-ref"], mergeMethod: seen["--merge-method"],
    deleteRemoteBranch: delRaw === "true",
    ...(seen["--expires-at"] === undefined ? {} : { expiresAt: seen["--expires-at"] }),
    ...(seen["--candidate"] === undefined ? {} : { candidate: seen["--candidate"] }),
    ...(seen["--request"] === undefined ? {} : { requestPath: seen["--request"], proofPath: seen["--proof"] }),
    ...(seen["--audit-store"] === undefined ? {} : { auditStore: seen["--audit-store"] }),
  };
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const err = io.stderr ?? ((s) => process.stderr.write(s));
  const parsed = parsePrMergeExecutorArgs(argv);
  if (!parsed.ok) {
    err(`${parsed.error}\n`);
    return 2;
  }
  if (parsed.help) {
    out(`${USAGE}\n`);
    return 0;
  }
  const res = parsed.subcommand === "prepare" ? preparePrMerge(parsed) : await executePrMerge(parsed);
  out(`${JSON.stringify(res, null, 2)}\n`);
  return res.ok ? 0 : 1;
}

if (isDirectInvocation(import.meta.url)) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
