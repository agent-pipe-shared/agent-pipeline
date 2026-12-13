// SPDX-License-Identifier: SUL-1.0
/**
 * Leaf cryptographic, validation, readiness, and disclosure core for ADR-0131 PR-merge authorization.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonical, createPoApprovalIntent } from "./po-approval-proof.mjs";
import { CALIBRATION_PATHS } from "./project-authority.mjs";
import { resolveSecurityRemoteIdentity } from "./security-remote-identity.mjs";

export const PR_MERGE_BINDING_SCHEMA = "pipeline.pr-merge-binding.v1";
export const PR_MERGE_REQUEST_SCHEMA = "pipeline.pr-merge-request.v1";
export const PR_MERGE_RESULT_SCHEMA = "pipeline.pr-merge-result.v1";
export const PR_MERGE_METHODS = Object.freeze(["merge", "squash", "rebase"]);
export const PR_MERGE_KIND = "pr-merge";

const REF_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const SHA_RE = /^[a-f0-9]{64}$/u;
const OID_RE = /^[a-f0-9]{40,64}$/u;
const ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;
const REMOTE_RE = /^[A-Za-z0-9._-]{1,80}$/u;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/u;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) => isObject(value)
  && Object.keys(value).length === keys.length
  && keys.every((key) => Object.hasOwn(value, key));
const validBranchRef = (value) => typeof value === "string"
  && REF_RE.test(value)
  && !value.includes("..")
  && !value.endsWith("/")
  && !value.includes("//");
const validIso = (value) => typeof value === "string"
  && Number.isFinite(Date.parse(value))
  && new Date(Date.parse(value)).toISOString() === value;
const stripHeads = (ref) => (typeof ref === "string" && ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref);
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

export function validatePrMergeBinding(value) {
  return exactKeys(value, ["schema", "baseRef", "mergeMethod", "deleteRemoteBranch", "repositoryFingerprint"])
    && value.schema === PR_MERGE_BINDING_SCHEMA
    && validBranchRef(value.baseRef)
    && PR_MERGE_METHODS.includes(value.mergeMethod)
    && typeof value.deleteRemoteBranch === "boolean"
    && SHA_RE.test(value.repositoryFingerprint ?? "");
}

export function buildPrMergeBinding({
  baseRef,
  headRef = null,
  mergeMethod = "merge",
  deleteRemoteBranch = false,
  repositoryFingerprint,
} = {}) {
  if (headRef !== null && headRef !== undefined) {
    if (typeof headRef !== "string" || headRef.trim() === "") {
      throw Object.assign(new TypeError("PR-MERGE-BINDING-INVALID: headRef must be null or a non-empty string"), { code: "PR-MERGE-BINDING-INVALID" });
    }
    const headFull = headRef.startsWith("refs/heads/") ? headRef : `refs/heads/${headRef}`;
    if (headFull === baseRef) {
      throw Object.assign(new TypeError("PR-MERGE-SELF-TARGET: baseRef and headRef must not be identical"), { code: "PR-MERGE-SELF-TARGET" });
    }
  }
  const binding = {
    schema: PR_MERGE_BINDING_SCHEMA,
    baseRef,
    mergeMethod,
    deleteRemoteBranch,
    repositoryFingerprint,
  };
  if (!validatePrMergeBinding(binding)) {
    throw Object.assign(new TypeError("PR-MERGE-BINDING-INVALID: invalid PR-merge binding fields"), { code: "PR-MERGE-BINDING-INVALID" });
  }
  return binding;
}

export function resolvePrMergeBindingForPush({
  dir,
  remote,
  destination,
  prBase,
  mergeMethod = "merge",
  deleteRemoteBranch = "false",
} = {}) {
  if (deleteRemoteBranch !== "true" && deleteRemoteBranch !== "false") {
    return { ok: false, code: "PR-MERGE-DELETE-FLAG-INVALID", message: "--delete-remote-branch must be \"true\" or \"false\"" };
  }
  const identity = resolveSecurityRemoteIdentity(dir, remote);
  if (!identity.ok) {
    return { ok: false, code: "PR-MERGE-REMOTE-IDENTITY-UNAVAILABLE", message: `remote "${remote}" identity unavailable (${identity.reason})` };
  }
  try {
    const prMerge = buildPrMergeBinding({
      baseRef: prBase,
      headRef: destination,
      mergeMethod,
      deleteRemoteBranch: deleteRemoteBranch === "true",
      repositoryFingerprint: identity.repositorySha256,
    });
    return { ok: true, prMerge };
  } catch (error) {
    return { ok: false, code: error?.code ?? "PR-MERGE-BINDING-INVALID", message: String(error?.message ?? error) };
  }
}

export function parseGitHubRepoCoordinates(remoteUrl) {
  if (typeof remoteUrl !== "string") return null;
  const raw = remoteUrl.trim();
  if (raw === "" || /\s/u.test(raw)) return null;
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/u.exec(raw);
  if (scp !== null) {
    const [, host, owner, repo] = scp;
    if (!SEGMENT_RE.test(owner) || !SEGMENT_RE.test(repo) || owner === "." || owner === ".." || repo === "." || repo === "..") return null;
    return { owner, repo, host };
  }
  let parsed;
  try { parsed = new URL(raw); } catch { return null; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "ssh:") return null;
  if (!parsed.hostname || parsed.search !== "" || parsed.hash !== "") return null;
  const parts = parsed.pathname.replace(/^\/+|\/+$/gu, "").split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/u, "");
  if (!SEGMENT_RE.test(owner) || !SEGMENT_RE.test(repo) || owner === "." || owner === ".." || repo === "." || repo === "..") return null;
  return { owner, repo, host: parsed.hostname };
}

export function readProjectBranchModel(root) {
  if (typeof root !== "string" || root === "") return null;
  for (const rel of CALIBRATION_PATHS) {
    try {
      const full = join(resolve(root), rel);
      if (!existsSync(full)) continue;
      const parsed = JSON.parse(readFileSync(full, "utf8"));
      if (isObject(parsed) && typeof parsed.branchModel === "string" && parsed.branchModel.trim() !== "") {
        return parsed.branchModel.trim();
      }
    } catch { /* try next calibration path */ }
  }
  return null;
}

const REQUEST_KEYS = Object.freeze([
  "schema", "intentSha256", "approvalIntent", "featureId", "prNumber", "candidate",
  "remote", "repositoryFingerprint", "headRef", "baseRef", "mergeMethod", "deleteRemoteBranch", "expiresAt",
]);

export function createPrMergeRequest({
  featureId,
  candidate,
  prNumber,
  remote,
  repositoryFingerprint,
  headRef,
  baseRef,
  mergeMethod = "merge",
  deleteRemoteBranch = false,
  expiresAt,
} = {}) {
  if (!ID_RE.test(featureId ?? "")
    || !exactKeys(candidate, ["commit", "tree"])
    || !OID_RE.test(candidate.commit ?? "")
    || !OID_RE.test(candidate.tree ?? "")
    || candidate.commit === candidate.tree
    || !Number.isSafeInteger(prNumber) || prNumber < 1
    || typeof remote !== "string" || !REMOTE_RE.test(remote)
    || !SHA_RE.test(repositoryFingerprint ?? "")
    || !validBranchRef(headRef)
    || !validBranchRef(baseRef)
    || headRef === baseRef
    || !PR_MERGE_METHODS.includes(mergeMethod)
    || typeof deleteRemoteBranch !== "boolean"
    || !validIso(expiresAt)) {
    throw new TypeError("PR-MERGE-REQUEST-INVALID: invalid PR-merge request parameters");
  }
  const subject = {
    schema: PR_MERGE_REQUEST_SCHEMA,
    featureId,
    prNumber,
    remote,
    repositoryFingerprint,
    headRef,
    baseRef,
    mergeMethod,
    deleteRemoteBranch,
    expiresAt,
  };
  const subjectSha256 = sha256Hex(canonical(subject));
  const approvalIntent = createPoApprovalIntent({
    kind: PR_MERGE_KIND,
    featureId,
    planSha256: subjectSha256,
    specSha256: subjectSha256,
    candidate: { commit: candidate.commit, tree: candidate.tree },
    policyRevision: "pr-merge-v1",
    subjectSha256,
    decision: "approved",
  });
  return {
    schema: PR_MERGE_REQUEST_SCHEMA,
    intentSha256: approvalIntent.sha256,
    approvalIntent,
    featureId,
    prNumber,
    candidate: { commit: candidate.commit, tree: candidate.tree },
    remote,
    repositoryFingerprint,
    headRef,
    baseRef,
    mergeMethod,
    deleteRemoteBranch,
    expiresAt,
  };
}

export function validatePrMergeRequest(record) {
  if (!exactKeys(record, REQUEST_KEYS) || record.schema !== PR_MERGE_REQUEST_SCHEMA) return false;
  try {
    const rebuilt = createPrMergeRequest(record);
    return canonical(rebuilt) === canonical(record);
  } catch {
    return false;
  }
}

export function describePrMergeRequest(record, intentSha256) {
  if (!SHA_RE.test(intentSha256 ?? "") || !validatePrMergeRequest(record) || record.intentSha256 !== intentSha256) {
    return null;
  }
  return {
    resolved: true,
    lines: [
      `action: merge pull request #${record.prNumber} on remote ${record.remote}`,
      `feature: ${record.featureId}`,
      `pull request: #${record.prNumber}`,
      `candidate commit: ${record.candidate.commit}`,
      `candidate tree: ${record.candidate.tree}`,
      `remote: ${record.remote}`,
      `repository fingerprint: ${record.repositoryFingerprint}`,
      `branch merge: ${record.headRef} -> ${record.baseRef}`,
      `merge method: ${record.mergeMethod}`,
      `delete remote branch: ${record.deleteRemoteBranch} (${record.deleteRemoteBranch ? "yes" : "no"})`,
      "local checkout switch: no local checkout switch (merges remotely only)",
      `expires at: ${record.expiresAt}`,
    ],
  };
}

export function prMergeConfirmationLines(kind, subject, language = "en") {
  if (kind !== "push" || !validatePrMergeBinding(subject?.prMerge)) return [];
  const de = /^de(?:[-_]|$)/iu.test(String(language ?? ""));
  const pm = subject.prMerge;
  const dest = typeof subject.destination === "string" ? subject.destination : "branch";
  return de
    ? [
      `PR-Merge-Zielbranch: ${pm.baseRef}`,
      `PR-Merge-Methode: ${pm.mergeMethod}`,
      `PR-Merge Remote-Branch löschen: ${pm.deleteRemoteBranch}`,
      `PR-Merge Repository-Fingerabdruck: ${pm.repositoryFingerprint}`,
      `Diese Push-Freigabe autorisiert ZUSÄTZLICH das Mergen des PR für ${dest} in ${pm.baseRef} per ${pm.mergeMethod} (Remote-Branch löschen: ${pm.deleteRemoteBranch}; kein lokaler Checkout-Wechsel).`,
    ]
    : [
      `pr-merge base ref: ${pm.baseRef}`,
      `pr-merge method: ${pm.mergeMethod}`,
      `pr-merge delete remote branch: ${pm.deleteRemoteBranch}`,
      `pr-merge repository fingerprint: ${pm.repositoryFingerprint}`,
      `this push approval ALSO authorizes merging the PR for ${dest} into ${pm.baseRef} using ${pm.mergeMethod} (delete remote branch: ${pm.deleteRemoteBranch}; no local checkout switch).`,
    ];
}

const PENDING_STATUSES = new Set(["QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED"]);
const PASSING_CONCLUSIONS = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

function classifyChecks(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return { pending: false, failed: false };
  let pending = false;
  for (const item of rollup) {
    if (!isObject(item)) return { pending: false, failed: true };
    if (typeof item.status === "string") {
      const st = item.status.toUpperCase();
      if (PENDING_STATUSES.has(st)) { pending = true; continue; }
      if (st === "COMPLETED") {
        const conc = typeof item.conclusion === "string" ? item.conclusion.toUpperCase() : "";
        if (conc === "") { pending = true; continue; }
        if (!PASSING_CONCLUSIONS.has(conc)) return { pending: false, failed: true };
        continue;
      }
      return { pending: false, failed: true };
    }
    if (typeof item.state === "string") {
      const state = item.state.toUpperCase();
      if (state === "PENDING" || state === "EXPECTED") { pending = true; continue; }
      if (state === "SUCCESS") continue;
      return { pending: false, failed: true };
    }
    return { pending: false, failed: true };
  }
  return { pending, failed: false };
}

function repoIdentityRefusal(pr, expectedOwner, expectedRepo) {
  if (pr.isCrossRepository === true) return { ok: false, code: "PR-MERGE-FORK-REFUSED", reason: "cross-repository or fork pull requests are refused" };
  if (pr.isCrossRepository !== false) return { ok: false, code: "PR-MERGE-REPO-UNVERIFIED", reason: "PR repository fork status (isCrossRepository) is missing" };
  const headOwner = pr.headRepositoryOwner?.login;
  const headRepo = pr.headRepository?.name;
  let urlOwner = null;
  let urlRepo = null;
  if (typeof pr.url === "string") {
    try {
      const parts = new URL(pr.url).pathname.replace(/^\/+|\/+$/gu, "").split("/");
      if (parts.length >= 4 && parts[2] === "pull") { urlOwner = parts[0]; urlRepo = parts[1]; }
    } catch { return { ok: false, code: "PR-MERGE-REPO-UNVERIFIED", reason: "PR URL is malformed" }; }
  }
  const ownerObserved = headOwner ?? urlOwner;
  const repoObserved = headRepo ?? urlRepo;
  if (typeof ownerObserved !== "string" || typeof repoObserved !== "string") {
    return { ok: false, code: "PR-MERGE-REPO-UNVERIFIED", reason: "PR owner or repository name is missing" };
  }
  if (typeof expectedOwner === "string" && expectedOwner !== "" && ownerObserved.toLowerCase() !== expectedOwner.toLowerCase()) {
    return { ok: false, code: "PR-MERGE-REPO-MISMATCH", reason: `PR owner ${ownerObserved} does not match expected ${expectedOwner}` };
  }
  if (typeof expectedRepo === "string" && expectedRepo !== "" && repoObserved.toLowerCase() !== expectedRepo.toLowerCase()) {
    return { ok: false, code: "PR-MERGE-REPO-MISMATCH", reason: `PR repository ${repoObserved} does not match expected ${expectedRepo}` };
  }
  if (urlOwner !== null && expectedOwner && urlOwner.toLowerCase() !== expectedOwner.toLowerCase()) {
    return { ok: false, code: "PR-MERGE-REPO-MISMATCH", reason: `PR URL owner ${urlOwner} does not match expected ${expectedOwner}` };
  }
  if (urlRepo !== null && expectedRepo && urlRepo.toLowerCase() !== expectedRepo.toLowerCase()) {
    return { ok: false, code: "PR-MERGE-REPO-MISMATCH", reason: `PR URL repo ${urlRepo} does not match expected ${expectedRepo}` };
  }
  return null;
}

export function classifyPrReadiness({
  pr,
  expectedOwner,
  expectedRepo,
  expectedHeadBranch,
  expectedBaseBranch,
  expectedHeadCommit,
} = {}) {
  if (!isObject(pr)) return { ok: false, code: "PR-MERGE-PR-INVALID", reason: "PR payload is missing or invalid" };
  const repoError = repoIdentityRefusal(pr, expectedOwner, expectedRepo);
  if (repoError !== null) return repoError;

  const headBranch = stripHeads(expectedHeadBranch);
  const baseBranch = stripHeads(expectedBaseBranch);
  if (pr.state === "MERGED"
    && pr.headRefOid === expectedHeadCommit
    && pr.baseRefName === baseBranch
    && (!headBranch || pr.headRefName === headBranch)) {
    const mergeCommit = typeof pr.mergeCommit === "string" ? pr.mergeCommit : pr.mergeCommit?.oid ?? null;
    return { ok: true, state: "already-merged", mergeCommit, mergedAt: pr.mergedAt ?? null };
  }
  if (pr.state !== "OPEN") return { ok: false, code: "PR-MERGE-NOT-OPEN", reason: `PR state is ${String(pr.state)}` };
  if (pr.isDraft === true) return { ok: false, code: "PR-MERGE-DRAFT", reason: "PR is still a draft" };
  if (pr.headRefName !== headBranch) return { ok: false, code: "PR-MERGE-HEAD-REF-MISMATCH", reason: `PR head ref ${String(pr.headRefName)} does not match ${String(headBranch)}` };
  if (pr.headRefOid !== expectedHeadCommit) return { ok: false, code: "PR-MERGE-HEAD-COMMIT-MISMATCH", reason: `PR head commit ${String(pr.headRefOid)} does not match ${String(expectedHeadCommit)}` };
  if (pr.baseRefName !== baseBranch) return { ok: false, code: "PR-MERGE-BASE-REF-MISMATCH", reason: `PR base ref ${String(pr.baseRefName)} does not match ${String(baseBranch)}` };
  if (pr.mergeable === "CONFLICTING") return { ok: false, code: "PR-MERGE-CONFLICT", reason: "PR has merge conflicts" };

  const checks = classifyChecks(pr.statusCheckRollup);
  if (checks.failed) return { ok: false, code: "PR-MERGE-CHECKS-FAILED", reason: "PR has failing status checks" };
  if (checks.pending) return { ok: false, code: "PR-MERGE-CHECKS-PENDING", retryable: true, reason: "PR status checks are still pending" };
  if (pr.mergeStateStatus === "BLOCKED") return { ok: false, code: "PR-MERGE-POLICY-BLOCKED", reason: "PR merge is blocked by repository policy" };
  return { ok: true, state: "ready" };
}

export function buildPrMergeArgv({ prNumber, mergeMethod, headCommit } = {}) {
  if (!Number.isSafeInteger(prNumber) || prNumber < 1
    || !PR_MERGE_METHODS.includes(mergeMethod)
    || typeof headCommit !== "string" || !OID_RE.test(headCommit)) {
    throw new TypeError("invalid PR merge argv inputs");
  }
  return ["pr", "merge", String(prNumber), `--${mergeMethod}`, "--match-head-commit", headCommit];
}

export function buildRemoteBranchDeleteApiArgv({ owner, repo, headBranch } = {}) {
  if (typeof owner !== "string" || owner === "" || owner.includes("/") || owner === "." || owner === ".."
    || typeof repo !== "string" || repo === "" || repo.includes("/") || repo === "." || repo === ".."
    || typeof headBranch !== "string" || headBranch === "") {
    throw new TypeError("invalid remote branch delete argv inputs");
  }
  const branch = stripHeads(headBranch);
  const segments = branch.split("/");
  if (segments.length === 0 || segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new TypeError("invalid remote branch name");
  }
  return [
    "api", "-X", "DELETE",
    `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${segments.map(encodeURIComponent).join("/")}`,
  ];
}
