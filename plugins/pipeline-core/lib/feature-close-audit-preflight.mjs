// SPDX-License-Identifier: SUL-1.0
/** Read-only preflight. Snapshot qualification never closes a feature. */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { evidenceIndexFromLsTree, planAuditBundle, verifyAuditBundle } from "./audit-bundle.mjs";
import { validateFeaturePackage } from "./feature-package-topology.mjs";
import { canonicalSha256, canonicalizeJson } from "./governance-event.mjs";
import { verifyEvidenceSatisfiesBoundary } from "./verify-selection.mjs";

const ID = /^[a-z][a-z0-9-]{2,63}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const same = (a, b) => canonicalizeJson(a) === canonicalizeJson(b);
function safePath(root, relative) {
  if (typeof relative !== "string" || /[\\:\x00-\x1f]/u.test(relative) || relative.split("/").some(p => !p || p === "." || p === "..")) throw new Error("FCA-UNSAFE-PATH");
  let current = root;
  for (const part of relative.split("/")) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error("FCA-SYMLINK"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return current;
}
function blocked(code, remedy) { return { schema: "pipeline.feature-close-audit-preflight.v1", status: "blocked", code, remedy, mutation: false, requiresAdditionalApproval: false }; }

// Q3: `evidence` (optional) names the approval trace report, detached proofs, release Verify record and security scan the
// bundle carries (see lib/audit-bundle.mjs); the bundle is always bound to the exact `candidate` asked for.
export async function planFeatureCloseAudit({ repositoryRoot, featureId, candidate, manifestPath, coreVersion, packs, outputPath, evidence, proofs, authoritativeResult } = {}) {
  if (!ID.test(featureId ?? "")) return blocked("FCA-FEATURE-ID", "Supply the exact active feature ID as one safe path component.");
  if (!candidate || Object.keys(candidate).sort().join() !== "commit,tree" || !OID.test(candidate.commit ?? "") || !OID.test(candidate.tree ?? "") || candidate.commit === candidate.tree || /^0+$/u.test(candidate.commit) || /^0+$/u.test(candidate.tree)) return blocked("FCA-CANDIDATE", "Resolve the qualified source candidate commit and tree before planning its snapshot.");
  if (!Array.isArray(packs) || packs.length === 0) return blocked("FCA-POLICY-REQUIRED", "Resolve the applicable organization policy packs and core version through the existing policy workflow; do not invent a policy to complete closure. The shipped core baseline pack can be named by id in the audit request: \"packs\":[\"pipeline-core-baseline\"] (docs/organization-policy-packs.md).");
  try {
    const root = realpathSync(resolve(repositoryRoot));
    safePath(root, manifestPath);
    const check = validateFeaturePackage(root, manifestPath);
    if (!check.ok || check.receipt.featureId !== featureId || check.receipt.state !== "completed" || !same(check.receipt.candidate, candidate)) {
      // Candidate 16b: say which condition failed. A commit made after the registration moves HEAD away from the package's candidate.
      const why = !check.ok ? `the package does not validate (${check.code ?? check.reason ?? "invalid"})`
        : check.receipt.featureId !== featureId ? `the package belongs to feature ${check.receipt.featureId}, not ${featureId}`
        : check.receipt.state !== "completed" ? `the package state is ${check.receipt.state}, completed is required`
        : `the package candidate ${String(check.receipt.candidate?.commit).slice(0, 12)} is not the requested candidate ${candidate.commit.slice(0, 12)} (HEAD moved after the registration. Rerun finish-feature.mjs --one-shot with its --resume-lifecycle-id: it verifies the current HEAD and moves the package through verifying back to completed. By hand: verify-evidence-producer.mjs --mode candidate, register-feature-package.mjs --add-verify-evidence, then feature-package-plan and feature-package-apply to verifying and to completed)`;
      return blocked("FCA-PACKAGE", `Complete and reconcile the exact feature package, Result and candidate evidence before snapshot planning. Observed: ${why}.`);
    }
    const git = args => {
      // C28: `ls-tree -r` of a feature directory is far above the 1 MiB default buffer once the evidence has grown; a failed call returned null and the audit index was silently left out.
      const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
      return result.status === 0 ? result.stdout.trim() : null;
    };
    if (git(["rev-parse", "HEAD"]) !== candidate.commit || git(["rev-parse", "HEAD^{tree}"]) !== candidate.tree) return blocked("FCA-CANDIDATE-CHANGED", "Requalify the actual current candidate and re-plan; never relabel historical evidence.");
    const manifestBytes = readFileSync(safePath(root, manifestPath));
    const manifest = JSON.parse(manifestBytes);
    const results = manifest.artifacts.filter(a => a.class === "result");
    if (results.length !== 1 || readFileSync(safePath(root, results[0].path)).length === 0) return blocked("FCA-RESULT", "Provide one non-empty digest-bound Result in the validated feature package.");
    let boundResult = { path: results[0].path, sha256: results[0].sha256 };
    if (authoritativeResult !== undefined) {
      const prd = manifest.artifacts.find(a => a.class === "prd" && a.authority === true);
      const prdDir = typeof prd?.path === "string" && prd.path.includes("/") ? prd.path.slice(0, prd.path.lastIndexOf("/")) : null;
      const validShape = authoritativeResult !== null && typeof authoritativeResult === "object" && !Array.isArray(authoritativeResult)
        && typeof authoritativeResult.path === "string" && /^[a-f0-9]{64}$/u.test(authoritativeResult.sha256 ?? "");
      if (!validShape || results[0].authority !== false || results[0].mutability !== "immutable" || results[0].path !== `specs/${featureId}/result.md`
        || prdDir === null || prdDir === `specs/${featureId}` || authoritativeResult.path !== `${prdDir}/result.md`) {
        return blocked("FCA-RESULT", "Authoritative dated-folder Result override applies only when the package holds a generated stub and the authoritative Result lives beside the dated PRD.");
      }
      const authBytes = readFileSync(safePath(root, authoritativeResult.path));
      if (authBytes.length === 0 || hash(authBytes) !== authoritativeResult.sha256) return blocked("FCA-RESULT", "Authoritative dated-folder Result is empty or its digest does not match disk bytes.");
      boundResult = { path: authoritativeResult.path, sha256: authoritativeResult.sha256 };
    }
    // Candidate 16b: a refusal names the evidence it examined and why each file was rejected (the boundary rule was invisible before).
    const rejection = a => {
      try {
        const value = JSON.parse(readFileSync(safePath(root, a.path), "utf8"));
        if (value.schema !== "pipeline.verify-evidence.v0") return "not Verify evidence (schema)";
        if (value.exitCode !== 0) return `the run did not pass (exit code ${value.exitCode})`;
        if (!same(value.candidate, candidate) || value.commit !== candidate.commit || value.tree !== candidate.tree) return `it is bound to another candidate (${String(value.commit).slice(0, 12)}), not ${candidate.commit.slice(0, 12)}`;
        if (!verifyEvidenceSatisfiesBoundary(value, "candidate")) return "it does not satisfy the candidate boundary: the run must use --mode candidate, be full and omit nothing (a release-mode run satisfies only release/push)";
        return null;
      } catch { return "unreadable or not JSON"; }
    };
    const evidenceFiles = manifest.artifacts.filter(a => a.class === "candidate-evidence");
    const qualification = evidenceFiles.find(a => rejection(a) === null);
    if (!qualification) {
      const seen = evidenceFiles.map(a => `${a.path}: ${rejection(a)}`).join("; ") || "the package holds no candidate-evidence file";
      return blocked("FCA-QUALIFICATION", `Produce passing candidate-bound Verify evidence (--mode candidate, full) and bind it into the package. Diagnostic or stale evidence is not qualification. Examined: ${seen}.`);
    }
    let bundlePlan;
    // C21E: the auditor's index is generated here, from the candidate's own tree, so it travels in the bundle and in the push.
    const evidenceIndex = evidenceIndexFromLsTree(git(["ls-tree", "-r", candidate.commit, "--", `specs/${featureId}`]));
    try { bundlePlan = planAuditBundle({ repositoryRoot: root, manifestPath, bundleId: featureId, coreVersion, packs, candidate, ...(evidence !== undefined ? { evidence } : {}), ...(proofs !== undefined ? { proofs } : {}), ...(evidenceIndex !== null ? { evidenceIndex } : {}), ...(authoritativeResult !== undefined ? { authoritativeResult: boundResult } : {}) }); }
    catch (error) { return blocked(error.code ?? "FCA-POLICY-INVALID", "Validate the package and applicable organization policy using their existing preparation workflows."); }
    const destination = outputPath ?? `audit-bundles/${featureId}/${candidate.commit}`;
    const target = safePath(root, destination);
    const binding = { featureId, candidate, outputPath: destination, packageManifest: { path: manifestPath, sha256: hash(manifestBytes) }, result: boundResult, qualification: { path: qualification.path, sha256: qualification.sha256 }, bundlePlan };
    let status = "build-required", existingManifestSha256 = null;
    let exists = false;
    try { exists = lstatSync(target).isDirectory(); if (!exists) return blocked("FCA-OUTPUT-COLLISION", "Preserve the existing output; select another explicit destination or inspect the collision."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (exists) {
      const bytes = readFileSync(safePath(root, `${destination}/manifest.json`));
      const prior = JSON.parse(bytes);
      // Check every manifest-selected path before the existing verifier reads it.
      if (!Array.isArray(prior.artifacts)) return blocked("FCA-OUTPUT-COLLISION", "Preserve the malformed existing snapshot and inspect it before retry.");
      for (const artifact of prior.artifacts) safePath(root, `${destination}/${artifact.path}`);
      safePath(root, `${destination}/README.md`);
      const verification = await verifyAuditBundle({ bundleRoot: target });
      const expectedArtifacts = bundlePlan.artifacts.map(a => ({ path: a.bundlePath, sourcePath: a.sourcePath, sha256: a.sha256 }));
      if (verification.status !== "verified" || !prior.readmeSha256 || prior.bundleId !== featureId || !same(prior.candidate, candidate) || prior.effectivePolicySha256 !== bundlePlan.effectivePolicySha256 || !same(prior.artifacts, expectedArtifacts) || !same(prior.evidence ?? null, bundlePlan.evidence ?? null) || !same(prior.proofs ?? null, bundlePlan.proofs?.map(p => ({ kind: p.kind, path: p.bundlePath, sha256: p.sha256, intentSha256: p.intentSha256 })) ?? null) || (Object.hasOwn(prior, "evidenceIndex") && !same(prior.evidenceIndex, bundlePlan.evidenceIndex ?? null))) return blocked("FCA-OUTPUT-COLLISION", "Existing snapshot is incomplete, changed or differently bound. Preserve it; inspect and use a distinct explicit output if recovery requires it.");
      status = "reuse-verified";
      existingManifestSha256 = hash(bytes);
    }
    // Q3: when evidence was named, the summary the close reads names the human-approval trace verdict and every typed gap.
    const humanApproval = bundlePlan.evidence ? { traceStatus: bundlePlan.evidence.traceStatus, gaps: bundlePlan.evidence.items.filter((item) => item.status === "gap" || item.code !== null).map((item) => `${item.item}:${item.code}`) } : null;
    return { schema: "pipeline.feature-close-audit-preflight.v1", status, ...binding, planSha256: canonicalSha256(binding), existingManifestSha256, ...(humanApproval ? { humanApproval } : {}), mutation: false, requiresAdditionalApproval: false,
      assurance: "candidate-bound-local-snapshot-not-closure-or-backup", nextStep: status === "build-required" ? "Revalidate this plan, create missing destination parents safely, build create-only with bundlePlan, then verify before close." : "Revalidate the exact bundle and source bindings before the existing governed close transition." };
  } catch (error) { return blocked(error.message?.startsWith("FCA-") ? error.message : "FCA-INPUT-UNAVAILABLE", "Inspect missing, malformed or unsafe package/output inputs; preserve existing files and re-plan without writes."); }
}
