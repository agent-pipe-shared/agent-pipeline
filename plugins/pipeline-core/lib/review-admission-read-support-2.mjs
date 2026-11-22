// SPDX-License-Identifier: SUL-1.0
// Guard module "review-admission-read-support-2" (layer 1), split out of review-admission-read.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { relative, resolve, join, parse, sep } from "node:path";
import { verifyPoApprovalProof } from "./po-approval-proof.mjs";
import { readCriticalHumanProofPolicy } from "./critical-human-proof-policy-read.mjs";
import { QUALITY_PACKAGE_COMMIT_AUTHORIZATION_SCHEMA, QUALITY_PACKAGE_POLICY_PATH, SIGNED_QUALITY_PACKAGE_SCHEMA, SQP_OID, SQP_SHA256, authorizationDirectory, changedPathsFromPatch, gitReportedPathIsSamePhysicalPath, physicalQualityPackageFile, qualityPackageIntentSha256, receiptModeBitsRefused, runGit, safeRepositoryPath, sqpDigest, sqpFail, sqpOwn } from "./review-admission-read-support-1.mjs";

export function targetModeFromPatch(root, record, path) {
  const sections = record.unifiedDiff.split(/(?=^diff --git )/mu);
  const section = sections.find((part) => part.split("\n").some((line) => line === `+++ b/${path}`));
  if (!section) return null;
  const newMode = /^(?:new file mode|new mode) (100644|100755)$/mu.exec(section)?.[1];
  if (newMode) return newMode;
  const prior = runGit(root, ["ls-tree", record.baseCommit, "--", path]).trim();
  const priorMatch = /^(100644|100755) blob [a-f0-9]{40,64}\t/u.exec(prior);
  return priorMatch?.[1] ?? null;
}

export function validatePackage(record) {
  if (!sqpOwn(record, ["schema", "baseCommit", "unifiedDiff", "expectedDigests", "intentSha256"]) || record.schema !== SIGNED_QUALITY_PACKAGE_SCHEMA || !SQP_OID.test(record.baseCommit) || typeof record.unifiedDiff !== "string" || !SQP_SHA256.test(record.intentSha256)) return null;
  if (record.expectedDigests === null || typeof record.expectedDigests !== "object" || Array.isArray(record.expectedDigests)) return null;
  const paths = Object.keys(record.expectedDigests).sort();
  if (paths.length === 0 || paths.some((path) => !safeRepositoryPath(path) || !SQP_SHA256.test(record.expectedDigests[path]))) return null;
  const patchPaths = changedPathsFromPatch(record.unifiedDiff);
  if (!patchPaths || patchPaths.length !== paths.length || patchPaths.some((path, index) => path !== paths[index])) return null;
  return record.intentSha256 === qualityPackageIntentSha256(record) ? paths : null;
}

export function committedTrustPolicy(root, proof) {
  // Presence, regular blob mode, index and worktree equality are independently
  // established. Authority is selected from HEAD bytes, never a caller's path.
  try {
    if (realpathSync(root) !== root || !gitReportedPathIsSamePhysicalPath(runGit(root, ["rev-parse", "--show-toplevel"]).trim(), root)) return null;
    const path = join(root, QUALITY_PACKAGE_POLICY_PATH);
    if (!physicalQualityPackageFile(path, root, 32768)) return null;
    const entry = runGit(root, ["ls-tree", "HEAD", "--", QUALITY_PACKAGE_POLICY_PATH]).trim();
    const match = /^(100644|100755) blob ([a-f0-9]{40,64})\tproject\/critical-human-proof\.json$/u.exec(entry);
    if (!match || runGit(root, ["ls-files", "-s", "--", QUALITY_PACKAGE_POLICY_PATH]).trim() !== match[1] + " " + match[2] + " 0\t" + QUALITY_PACKAGE_POLICY_PATH) return null;
    const blob = runGit(root, ["show", "HEAD:" + QUALITY_PACKAGE_POLICY_PATH]);
    if (!Buffer.from(blob).equals(readFileSync(path))) return null;
    // Reuse the full policy schema validator, then select exclusively from the
    // established committed blob rather than the reader's mutable return value.
    if (!readCriticalHumanProofPolicy(root).ok) return null;
    const policy = JSON.parse(blob);
    const anchors = policy.schema === "pipeline.critical-human-proof-policy.v3" ? policy.trustAnchors : [policy.trustAnchor];
    return Array.isArray(anchors) && typeof proof?.keyReference === "string"
      ? anchors.find(anchor => anchor?.keyReference === proof.keyReference) ?? null : null;
  } catch { return null; }
}

export function directoryHasNoSymlinkAncestors(path) {
  try {
    const parsed = parse(resolve(path));
    let cursor = parsed.root;
    for (const part of relative(parsed.root, resolve(path)).split(sep).filter(Boolean)) {
      cursor = join(cursor, part);
      const stat = lstatSync(cursor);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    }
    return true;
  } catch { return false; }
}

export function readExactAuthorization(root, intentSha256) {
  if (typeof intentSha256 !== "string" || !SQP_SHA256.test(intentSha256)) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
  const directory = authorizationDirectory(root);
  if (!directory) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
  const commonDir = resolve(directory, "../../../");
  if (!directoryHasNoSymlinkAncestors(commonDir)) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
  let cursor = commonDir;
  for (const part of relative(commonDir, directory).split(sep).filter(Boolean)) {
    cursor = join(cursor, part);
    try {
      const ancestor = lstatSync(cursor);
      if (!ancestor.isDirectory() || ancestor.isSymbolicLink()) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    } catch (error) {
      if (error?.code === "ENOENT") return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-ABSENT");
      return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    }
  }
  const target = join(directory, `${intentSha256}.json`);
  let stat;
  try { stat = lstatSync(target); }
  catch (error) {
    return sqpFail(error?.code === "ENOENT" ? "QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-ABSENT" : "QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || receiptModeBitsRefused(stat.mode) || stat.size === 0 || stat.size > 16 * 1024 * 1024) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
  try {
    const receipt = JSON.parse(readFileSync(target, "utf8"));
    if (!sqpOwn(receipt, ["schema", "packageIntent", "proof"]) || receipt.schema !== QUALITY_PACKAGE_COMMIT_AUTHORIZATION_SCHEMA) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    if (receipt.packageIntent.intentSha256 !== intentSha256) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    const paths = validatePackage(receipt.packageIntent);
    if (!paths || paths.includes(QUALITY_PACKAGE_POLICY_PATH)) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    const trustPolicy = committedTrustPolicy(root, receipt.proof);
    if (!trustPolicy || !verifyPoApprovalProof({ intent: { sha256: intentSha256 }, proof: receipt.proof, trustPolicy }).verified) return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID");
    return { ok: true, packageIntent: receipt.packageIntent, paths };
  } catch { return sqpFail("QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID"); }
}

/** Binds a committed import to its unique parent, complete changed-path set, exact blobs and modes. */
export function verifyQualityPackageIntegrationPostCommit({ repoRoot, commitSha, intentSha256 } = {}) {
  const root = typeof repoRoot === "string" ? resolve(repoRoot) : null;
  if (!root || typeof commitSha !== "string" || !SQP_OID.test(commitSha)) return sqpFail("QUALITY-PACKAGE-INTEGRATION-COMMIT-INVALID");
  const selected = readExactAuthorization(root, intentSha256);
  if (!selected.ok) return selected;
  try {
    const parents = runGit(root, ["rev-list", "--parents", "-n", "1", commitSha]).trim().split(/\s+/u).slice(1);
    if (parents.length !== 1 || parents[0] !== selected.packageIntent.baseCommit) return sqpFail("QUALITY-PACKAGE-INTEGRATION-PARENT-MISMATCH");
    const changed = runGit(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", commitSha]).split("\0").filter(Boolean).sort();
    if (changed.length !== selected.paths.length || changed.some((path, index) => path !== selected.paths[index])) return sqpFail("QUALITY-PACKAGE-INTEGRATION-PATH-MISMATCH");
    for (const path of selected.paths) {
      const treeEntry = runGit(root, ["ls-tree", commitSha, "--", path]).trim();
      const match = /^(100644|100755) blob ([a-f0-9]{40,64})\t/u.exec(treeEntry);
      if (!match || match[1] !== targetModeFromPatch(root, selected.packageIntent, path)) return sqpFail("QUALITY-PACKAGE-INTEGRATION-TREE-MISMATCH");
      const bytes = runGit(root, ["cat-file", "blob", match[2]]);
      if (sqpDigest(bytes) !== selected.packageIntent.expectedDigests[path]) return sqpFail("QUALITY-PACKAGE-INTEGRATION-TREE-MISMATCH");
    }
    return { ok: true, code: "QUALITY-PACKAGE-INTEGRATION-POSTCOMMIT-VERIFIED", intentSha256 };
  } catch { return sqpFail("QUALITY-PACKAGE-INTEGRATION-COMMIT-INVALID"); }
}
