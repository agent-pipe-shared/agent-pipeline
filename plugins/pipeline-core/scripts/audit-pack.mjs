#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Project-scoped, local audit-pack planner and create-only builder. */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalSha256, canonicalizeJson, parseStrictJson } from "../lib/governance-event.mjs";
import { validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { createPoApprovalIntent, verifyPoApprovalProof } from "../lib/po-approval-proof.mjs";
import { verifyQualityPackageIntegrationPostCommit } from "../lib/signed-quality-package.mjs";
import { parseIntegrationTrailerBlock } from "../lib/commit-message-policy.mjs";
import { readBoundConsumedCriticReceipt } from "../lib/critic-verify-lifecycle.mjs";
import { criticPoExceptionReportLines } from "../lib/critic-po-exception.mjs";
import { verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { SBOM_CLOSE_CODES, SBOM_DOCUMENT_FORMATS, sbomCloseRecordShape } from "../lib/sbom-close.mjs";
import { validateSbomPayload } from "../lib/sbom-manifest.mjs";
import { verifySbomOverrideEvidence } from "../lib/sbom-override-authority.mjs";
import { deriveGateEvidence } from "./publication-gate-evidence.mjs";

export const AUDIT_PACK_SCHEMA = "pipeline.audit-pack.v1";
export const AUDIT_PACK_PLAN_SCHEMA = "pipeline.audit-pack-plan.v1";
const SAFE_ID = /^[a-z][a-z0-9-]{2,63}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const SHA = /^[a-f0-9]{64}$/u;
const PACKET = /^[a-f0-9]{32}$/u;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const MAX_CRITIC_PACKETS = 16;
const MAX_APPROVAL_PAIRS = 16;
const MAX_COMMITS = 128;

function fail(code, message = "Audit pack operation is invalid.") { const error = new Error(message); error.code = code; throw error; }
function exact(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }
function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function git(root, args, encoding = "utf8") {
  const result = spawnSync("git", ["-C", root, ...args], { encoding, maxBuffer: 2 * 1024 * 1024, timeout: 5000, shell: false });
  if (result.error || result.status !== 0) fail("AP-GIT", `Git ${args[0]} could not establish the candidate.`);
  return result.stdout;
}
function gitCandidate(root) {
  const commit = String(git(root, ["rev-parse", "HEAD"])).trim();
  const tree = String(git(root, ["rev-parse", "HEAD^{tree}"])).trim();
  if (!OID.test(commit) || !OID.test(tree)) fail("AP-CANDIDATE");
  return { commit, tree };
}
function safeRelative(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256
    && !isAbsolute(value) && !/[\\:\0-\x1f]/u.test(value)
    && !value.split("/").some((part) => part === "" || part === "." || part === "..");
}
function physicalFile(root, path) {
  if (!safeRelative(path)) fail("AP-PATH");
  const absolute = resolve(root, path);
  const rel = relative(root, absolute);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("AP-PATH");
  let cursor = root;
  for (const part of path.split("/")) {
    cursor = join(cursor, part);
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink()) fail("AP-PATH-SYMLINK");
    if (cursor !== absolute && !stat.isDirectory()) fail("AP-PATH-PARENT");
    if (cursor === absolute && (!stat.isFile() || stat.size > MAX_SOURCE_BYTES)) fail("AP-SOURCE-SHAPE");
  }
  if (realpathSync(absolute) !== absolute) fail("AP-PATH-ALIAS");
  return absolute;
}
function sourceBytes(root, path, candidateCommit = null) {
  const absolute = physicalFile(root, path);
  const bytes = readFileSync(absolute);
  if (candidateCommit !== null) {
    const committed = git(root, ["show", `${candidateCommit}:${path}`], null);
    if (!Buffer.isBuffer(committed) || digest(committed) !== digest(bytes)) fail("AP-CANDIDATE-SOURCE-DRIFT");
  }
  return bytes;
}
function safeOutput(root, outputPath, packId) {
  if (outputPath !== `scratch/audit-packs/${packId}`) fail("AP-OUTPUT-SCOPE");
  const absolute = resolve(root, outputPath);
  const rel = relative(root, absolute);
  if (!rel || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("AP-OUTPUT-SCOPE");
  for (const part of ["scratch", "audit-packs"]) {
    const current = resolve(root, part === "scratch" ? "scratch" : "scratch/audit-packs");
    try { const st = lstatSync(current); if (!st.isDirectory() || st.isSymbolicLink()) fail("AP-OUTPUT-PARENT"); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  const ignored = spawnSync("git", ["-C", root, "check-ignore", "--quiet", outputPath], { encoding: "utf8", timeout: 3000, shell: false });
  if (ignored.error || ignored.status !== 0) fail("AP-OUTPUT-NOT-IGNORED");
  if (existsSync(absolute)) fail("AP-OUTPUT-EXISTS");
  return absolute;
}
function publicPackPath(featureId, packId) {
  return `specs/${featureId}/evidence/audit-packs/${packId}`;
}
function safePublicOutput(root, outputPath, featureId, packId) {
  if (!SAFE_ID.test(featureId ?? "") || outputPath !== publicPackPath(featureId, packId)) fail("AP-PUBLIC-OUTPUT-SCOPE");
  let cursor = root;
  for (const part of outputPath.split("/").slice(0, -1)) {
    cursor = join(cursor, part);
    if (!existsSync(cursor)) continue;
    const stat = lstatSync(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(cursor) !== cursor) fail("AP-PUBLIC-OUTPUT-PARENT");
  }
  const ignored = spawnSync("git", ["-C", root, "check-ignore", "--quiet", outputPath], { timeout: 3000, shell: false });
  if (ignored.error || ignored.status !== 1) fail("AP-PUBLIC-OUTPUT-IGNORED");
  const absolute = resolve(root, outputPath);
  if (existsSync(absolute)) fail("AP-OUTPUT-EXISTS");
  return absolute;
}
function candidatePackage(root, manifestPath) {
  const manifestBytes = sourceBytes(root, manifestPath);
  const checked = validateFeaturePackage(root, manifestPath);
  if (!checked.ok || !checked.receipt?.candidate || !checked.receipt?.featureId) fail("AP-FEATURE-PACKAGE");
  const candidate = gitCandidate(root);
  if (candidate.commit !== checked.receipt.candidate.commit || candidate.tree !== checked.receipt.candidate.tree) fail("AP-CANDIDATE-DRIFT");
  const manifest = parseStrictJson(manifestBytes);
  if (manifest.state !== "completed") fail("AP-PACKAGE-NOT-COMPLETED");
  const sources = [{ kind: "feature-package-manifest", path: manifestPath, sha256: digest(manifestBytes), candidateBound: false }];
  let total = manifestBytes.length;
  for (const artifact of manifest.artifacts) {
    const bytes = sourceBytes(root, artifact.path, candidate.commit);
    if (digest(bytes) !== artifact.sha256) fail("AP-ARTIFACT-DIGEST");
    total += bytes.length;
    if (total > MAX_TOTAL_BYTES) fail("AP-SOURCE-BUDGET");
    sources.push({ kind: artifact.class, path: artifact.path, sha256: artifact.sha256, candidateBound: true });
  }
  return { manifest, candidate, sources, totalBytes: total, featureId: manifest.feature.id };
}
function publicEvidencePath(featureId, path) {
  return path.startsWith("evidence/") || path.startsWith(`specs/${featureId}/evidence/`);
}
function approvals(root, featureId, pairs, candidate) {
  if (!Array.isArray(pairs) || pairs.length > MAX_APPROVAL_PAIRS) fail("AP-APPROVAL-INPUT");
  if (pairs.length === 0) return { verified: [], sources: [], sourceBytes: 0, missing: ["public-approval-proof-not-referenced"] };
  const policy = readCriticalHumanProofPolicy(root);
  if (!policy?.ok || !Array.isArray(policy.trustAnchors)) fail("AP-APPROVAL-POLICY");
  const verified = []; const sources = []; let totalBytes = 0;
  for (const pair of pairs) {
    if (!exact(pair, ["intentPath", "proofPath"]) || !publicEvidencePath(featureId, pair.intentPath) || !publicEvidencePath(featureId, pair.proofPath)) fail("AP-APPROVAL-PATH");
    const intentBytes = sourceBytes(root, pair.intentPath);
    const proofBytes = sourceBytes(root, pair.proofPath);
    totalBytes += intentBytes.length + proofBytes.length;
    const intentRecord = parseStrictJson(intentBytes);
    const proof = parseStrictJson(proofBytes);
    const intent = exact(intentRecord, ["value", "sha256"]) ? intentRecord : null;
    if (!intent || !SHA.test(intent.sha256 ?? "") || !exact(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"])) fail("AP-APPROVAL-MALFORMED");
    let expectedIntent;
    try { expectedIntent = createPoApprovalIntent(intent.value); } catch { fail("AP-APPROVAL-MALFORMED"); }
    if (canonicalizeJson(expectedIntent) !== canonicalizeJson(intent)
      || intent.value.featureId !== featureId
      || intent.value.candidate.commit !== candidate.commit
      || intent.value.candidate.tree !== candidate.tree) fail("AP-APPROVAL-BINDING");
    const trustPolicy = policy.trustAnchors.find((entry) => entry.keyReference === proof.keyReference);
    const check = trustPolicy ? verifyPoApprovalProof({ intent, proof, trustPolicy }) : { verified: false };
    if (check.verified !== true) fail("AP-APPROVAL-INVALID");
    const intentSha256 = intent.sha256;
    verified.push({ kind: "po-approval", intentPath: pair.intentPath, intentSha256, intentSha256Digest: digest(intentBytes), proofPath: pair.proofPath, proofSha256: digest(proofBytes), verification: "canonical-po-approval-proof-verified" });
    sources.push({ kind: "public-approval-intent", path: pair.intentPath, sha256: digest(intentBytes), candidateBound: false });
    sources.push({ kind: "public-approval-proof", path: pair.proofPath, sha256: digest(proofBytes), candidateBound: false });
  }
  return { verified, sources, sourceBytes: totalBytes, missing: [] };
}
function qualityPackageIntegrations(root, candidate) {
  const log = String(git(root, ["log", `-n${MAX_COMMITS}`, "--format=%H%x00%B%x00", candidate.commit]));
  const fields = log.split("\0"); const found = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const commit = fields[index].trim(); const message = fields[index + 1] ?? "";
    if (!OID.test(commit)) continue;
    const trailer = parseIntegrationTrailerBlock(message);
    if (!trailer.ok) continue;
    const checked = verifyQualityPackageIntegrationPostCommit({ repoRoot: root, commitSha: commit, intentSha256: trailer.intentSha256 });
    if (!checked.ok) fail("AP-QUALITY-INTEGRATION-INVALID");
    found.push({ commit, intentSha256: trailer.intentSha256, verification: "canonical-quality-package-postcommit-verified" });
  }
  return found;
}
function critics(root, candidate, packetIds) {
  if (!Array.isArray(packetIds) || packetIds.length > MAX_CRITIC_PACKETS || packetIds.some((id) => !PACKET.test(id))) fail("AP-CRITIC-INPUT");
  if (packetIds.length === 0) return { verified: [], missing: ["fresh-critic-report-not-referenced"] };
  const gitCommonDir = String(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  const verified = [];
  for (const packetId of [...new Set(packetIds)]) {
    const bound = readBoundConsumedCriticReceipt({ gitCommonDir, criticPacketId: packetId, candidate });
    verified.push(criticReportSummary(bound, packetId, candidate));
  }
  return { verified, missing: [] };
}
/**
 * One audit-pack entry for a consumed Critic receipt. C33A (ADR-0110): a receipt with a PO exception fragment is never summarised as a Critic
 * review; its entry carries the kind `po-exception-critic-skip`, the approval mode and the report lines with every open finding.
 */
export function criticReportSummary(bound, packetId, candidate) {
  const fragment = bound.poException ?? null;
  return { kind: fragment === null ? "consumed-session-critic" : "po-exception-critic-skip", packetId, candidate: { ...candidate },
    reviewRange: bound.critic.reviewRange, reviewPass: bound.critic.reviewPass, receiptSha256: bound.criticReceiptSha256, verdictSha256: bound.critic.verdictSha256,
    findingCount: bound.critic.findingCount, assurance: bound.critic.assurance, verification: "canonical-consumed-critic-receipt-verified",
    ...(fragment === null ? {} : { poException: { mode: fragment.mode, report: criticPoExceptionReportLines(fragment) } }) };
}
function sourceKindCounts(sources) {
  return Object.fromEntries([...new Set(sources.map((source) => source.kind))].sort().map((kind) => [kind, sources.filter((source) => source.kind === kind).length]));
}

function verifyEvidence(root, featureId, candidate, path) {
  if (path === null) return { verified: null, sources: [], missing: ["candidate-verify-evidence-not-referenced"] };
  if (!publicEvidencePath(featureId, path)) fail("AP-VERIFY-EVIDENCE-PATH");
  const bytes = sourceBytes(root, path);
  const value = parseStrictJson(bytes);
  if (value.schema !== "pipeline.verify-evidence.v0" || value.exitCode !== 0
    || value.commit !== candidate.commit || value.tree !== candidate.tree
    || value.candidate?.commit !== candidate.commit || value.candidate?.tree !== candidate.tree
    || verifyEvidenceSatisfiesBoundary(value, "candidate") !== true) fail("AP-VERIFY-EVIDENCE-INVALID");
  return {
    verified: { path, sha256: digest(bytes), verification: "canonical-candidate-verify-selection-verified" },
    sources: [{ kind: "verify-evidence", path, sha256: digest(bytes), candidateBound: false }],
    missing: [],
  };
}
function securityEvidence(root, featureId, candidate, path) {
  if (path === null) return { verified: null, sources: [], missing: ["candidate-security-evidence-not-referenced"] };
  if (!publicEvidencePath(featureId, path)) fail("AP-SECURITY-EVIDENCE-PATH");
  const bytes = sourceBytes(root, path);
  const value = parseStrictJson(bytes);
  if (value.schema !== "pipeline.security-evidence.v0") fail("AP-SECURITY-EVIDENCE-INVALID");
  let derived;
  try { derived = deriveGateEvidence({ rootDir: root, gate: "security", sourcePath: path }); }
  catch { fail("AP-SECURITY-EVIDENCE-INVALID"); }
  if (derived.evidence.candidate.commit !== candidate.commit || derived.evidence.candidate.tree !== candidate.tree
    || derived.evidence.status !== "passed" || derived.source.sha256 !== digest(bytes)) fail("AP-SECURITY-EVIDENCE-INVALID");
  return {
    verified: { path, sha256: digest(bytes), verification: "canonical-security-gate-evidence-derived" },
    sources: [{ kind: "security-evidence", path, sha256: digest(bytes), candidateBound: false }],
    missing: [],
  };
}

function sbomEvidence(root, featureId, path) {
  if (path === null) return { verified: null, sources: [], sourceBytes: 0 };
  if (!publicEvidencePath(featureId, path)) fail("AP-SBOM-PATH");
  const bytes = sourceBytes(root, path);
  let record;
  try { record = parseStrictJson(bytes); } catch { fail("AP-SBOM-INVALID"); }
  if (!sbomCloseRecordShape(record)) fail("AP-SBOM-INVALID");
  const sources = [{ kind: "sbom-record", path, sha256: digest(bytes), candidateBound: false }];
  let totalBytes = bytes.length;
  const directory = path.slice(0, path.lastIndexOf("/") + 1);
  for (const doc of record.documents) {
    if (!doc.path.startsWith(directory) || doc.path.slice(directory.length).includes("/")) fail("AP-SBOM-DOCUMENT-PATH");
    const docBytes = sourceBytes(root, doc.path);
    if (digest(docBytes) !== doc.sha256) fail("AP-SBOM-DOCUMENT-INVALID");
    let parsedDoc;
    try { parsedDoc = parseStrictJson(docBytes); } catch { fail("AP-SBOM-DOCUMENT-INVALID"); }
    if (validateSbomPayload(doc.format, parsedDoc).valid !== true) fail("AP-SBOM-DOCUMENT-INVALID");
    totalBytes += docBytes.length;
    sources.push({ kind: "sbom-document", path: doc.path, sha256: doc.sha256, candidateBound: false });
  }
  if (record.status === "overridden") {
    const parts = {};
    for (const part of ["request", "proof"]) {
      const partPath = `${directory}override-${part}.json`;
      const partBytes = sourceBytes(root, partPath);
      try { parts[part] = parseStrictJson(partBytes); } catch { fail("AP-SBOM-OVERRIDE-INVALID"); }
      totalBytes += partBytes.length;
      sources.push({ kind: "sbom-override", path: partPath, sha256: digest(partBytes), candidateBound: false });
    }
    if (verifySbomOverrideEvidence({ record, request: parts.request, proof: parts.proof }) !== true) fail("AP-SBOM-OVERRIDE-INVALID");
  }
  return {
    verified: {
      path,
      sha256: digest(bytes),
      status: record.status,
      code: record.code,
      documents: record.documents.map(({ format, path: docPath, sha256: docSha256 }) => ({ format, path: docPath, sha256: docSha256 })),
      verification: "canonical-sbom-close-record-verified",
    },
    sources,
    sourceBytes: totalBytes,
  };
}

export function planAuditPack({ repositoryRoot, manifestPath, packId, outputPath, criticPacketIds = [], approvalPairs = [], verifyEvidencePath = null, securityEvidencePath = null, sbomRecordPath = null } = {}) {
  const root = realpathSync(resolve(repositoryRoot ?? ""));
  if (!SAFE_ID.test(packId ?? "")) fail("AP-PACK-ID");
  safeOutput(root, outputPath, packId);
  const pkg = candidatePackage(root, manifestPath);
  const approval = approvals(root, pkg.featureId, approvalPairs, pkg.candidate);
  const critic = critics(root, pkg.candidate, criticPacketIds);
  const verify = verifyEvidence(root, pkg.featureId, pkg.candidate, verifyEvidencePath);
  const security = securityEvidence(root, pkg.featureId, pkg.candidate, securityEvidencePath);
  const sbom = sbomEvidence(root, pkg.featureId, sbomRecordPath);
  const qualityIntegrations = qualityPackageIntegrations(root, pkg.candidate);
  if (pkg.totalBytes + approval.sourceBytes + sbom.sourceBytes + [...verify.sources, ...security.sources].reduce((sum, source) => sum + sourceBytes(root, source.path).length, 0) > MAX_TOTAL_BYTES) fail("AP-SOURCE-BUDGET");
  const sources = [...pkg.sources, ...approval.sources, ...verify.sources, ...security.sources, ...sbom.sources];
  const scanSources = sources.filter((entry) => entry.kind === "supply-chain" || /scan/iu.test(basename(entry.path)));
  const missingEvidence = [...approval.missing, ...critic.missing, ...verify.missing, ...security.missing];
  if (scanSources.length === 0) missingEvidence.push("candidate-bound-scan-artifact-not-present");
  const status = missingEvidence.length === 0 ? "complete" : "partial";
  const manifest = {
    schema: AUDIT_PACK_SCHEMA,
    packId,
    status,
    candidate: pkg.candidate,
    featureId: pkg.featureId,
    featurePackage: { path: manifestPath, sha256: pkg.sources[0].sha256, state: pkg.manifest.state },
    sources,
    sourceKindCounts: sourceKindCounts(sources),
    scanSources: scanSources.map((entry) => ({ path: entry.path, sha256: entry.sha256, binding: "candidate-feature-package-digest" })),
    approvals: approval.verified,
    verifyEvidence: verify.verified,
    securityEvidence: security.verified,
    ...(sbom.verified === null ? {} : { sbomEvidence: sbom.verified }),
    criticReports: critic.verified,
    qualityPackageIntegrations: qualityIntegrations,
    missingEvidence,
    outputPath,
    privacyOmissions: ["private keys", "operator profiles", "environment variables", "raw private Critic packet and report prose", "local quality-package authorization receipts"]
  };
  return { schema: AUDIT_PACK_PLAN_SCHEMA, status: "preview", pack: manifest, packSha256: canonicalSha256(manifest) };
}

function planShape(plan) {
  const baseKeys = ["schema", "packId", "status", "candidate", "featureId", "featurePackage", "sources", "sourceKindCounts", "scanSources", "approvals", "verifyEvidence", "criticReports", "qualityPackageIntegrations", "missingEvidence", "outputPath", "privacyOmissions"];
  const optKeys = ["securityEvidence", "sbomEvidence"].filter((key) => Object.hasOwn(plan?.pack ?? {}, key));
  return exact(plan, ["schema", "status", "pack", "packSha256"]) && plan.schema === AUDIT_PACK_PLAN_SCHEMA
    && plan.status === "preview" && exact(plan.pack, [...baseKeys, ...optKeys])
    && plan.pack.schema === AUDIT_PACK_SCHEMA && SAFE_ID.test(plan.pack.packId ?? "") && ["complete", "partial"].includes(plan.pack.status)
    && OID.test(plan.pack.candidate?.commit ?? "") && OID.test(plan.pack.candidate?.tree ?? "")
    && SHA.test(plan.packSha256 ?? "") && canonicalSha256(plan.pack) === plan.packSha256;
}
function README(pack) {
  const sources = pack.sources.map((entry) => `- ${entry.path} (${entry.kind}, SHA-256 ${entry.sha256})`).join("\n");
  const missing = pack.missingEvidence.length ? pack.missingEvidence.map((entry) => `- ${entry}`).join("\n") : "- None recorded by the pack planner.";
  return `# Audit pack: ${pack.packId}\n\nStatus: **${pack.status}**. Historical candidate: ${pack.candidate.commit} (tree ${pack.candidate.tree}).\n\n## Included candidate sources\n\n${sources}\n\n## Missing evidence\n\n${missing}\n\n## Privacy omissions\n\n${pack.privacyOmissions.map((entry) => `- ${entry}`).join("\n")}\n\nThis pack is a review aid, not a release approval or compliance certificate. Canonical verifiers were used when it was built for any included public PO proof, consumed Critic receipt, and signed quality-package integration. Offline verification checks archived bytes and, for a committed public pack, its Git blobs; it does not re-evaluate authority, freshness, or qualify the archive commit as the candidate.\n`;
}
/** Remove local packet correlation only after the ordinary builder has reverified it. */
export function projectPublicAuditPack(pack) {
  // C33A: a PO exception entry keeps its mode and its count line in public; the finding titles stay local, like a Critic entry's findings (only findingCount is public).
  return { ...pack, criticReports: pack.criticReports.map(({ packetId: _localPacketId, ...summary }) => (summary.poException === undefined ? summary
    : { ...summary, poException: { mode: summary.poException.mode, report: summary.poException.report.slice(0, 1) } })) };
}

export function buildAuditPack({ repositoryRoot, plan, outputPath = null } = {}) {
  if (!planShape(plan)) fail("AP-PLAN");
  const root = realpathSync(resolve(repositoryRoot ?? ""));
  const fresh = planAuditPack({
    repositoryRoot: root,
    manifestPath: plan.pack.featurePackage.path,
    packId: plan.pack.packId,
    outputPath: plan.pack.outputPath,
    criticPacketIds: plan.pack.criticReports.map((item) => item.packetId),
    approvalPairs: plan.pack.approvals.map((item) => ({ intentPath: item.intentPath, proofPath: item.proofPath })),
    verifyEvidencePath: plan.pack.verifyEvidence?.path ?? null,
    securityEvidencePath: plan.pack.securityEvidence?.path ?? null,
    sbomRecordPath: plan.pack.sbomEvidence?.path ?? null,
  });
  if (canonicalizeJson(fresh.pack) !== canonicalizeJson(plan.pack) || fresh.packSha256 !== plan.packSha256) fail("AP-PLAN-DRIFT");
  const publicArchive = outputPath !== null;
  const resolvedOutputPath = publicArchive ? outputPath : plan.pack.outputPath;
  const output = publicArchive
    ? safePublicOutput(root, resolvedOutputPath, plan.pack.featureId, plan.pack.packId)
    : safeOutput(root, resolvedOutputPath, plan.pack.packId);
  const current = gitCandidate(root);
  if (current.commit !== plan.pack.candidate.commit || current.tree !== plan.pack.candidate.tree) fail("AP-CANDIDATE-DRIFT");
  const content = [];
  let total = 0;
  for (const [index, source] of plan.pack.sources.entries()) {
    const bytes = sourceBytes(root, source.path, source.candidateBound ? current.commit : null);
    if (digest(bytes) !== source.sha256) fail("AP-SOURCE-DIGEST");
    total += bytes.length;
    if (total > MAX_TOTAL_BYTES) fail("AP-SOURCE-BUDGET");
    const ext = basename(source.path).replace(/[^a-z0-9.-]/giu, "_").slice(-40) || "artifact";
    content.push({ source, path: `artifacts/${String(index + 1).padStart(3, "0")}-${ext}`, bytes });
  }
  const parentPath = publicArchive ? join(root, "specs", plan.pack.featureId, "evidence", "audit-packs") : join(root, "scratch", "audit-packs");
  mkdirSync(parentPath, { recursive: true });
  for (const parent of publicArchive
    ? [join(root, "specs"), join(root, "specs", plan.pack.featureId), join(root, "specs", plan.pack.featureId, "evidence"), parentPath]
    : [join(root, "scratch"), parentPath]) {
    const stat = lstatSync(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(parent) !== parent) fail("AP-OUTPUT-PARENT");
  }
  mkdirSync(output, { recursive: false });
  mkdirSync(join(output, "artifacts"), { recursive: false });
  const artifacts = [];
  for (const item of content) {
    writeFileSync(join(output, item.path), item.bytes, { flag: "wx", mode: 0o644 });
    artifacts.push({ path: item.path, sourcePath: item.source.path, kind: item.source.kind, sha256: digest(item.bytes) });
  }
  const readmeBytes = Buffer.from(README(plan.pack), "utf8");
  const manifest = { schema: "pipeline.audit-pack-manifest.v1", pack: publicArchive ? projectPublicAuditPack(plan.pack) : plan.pack, artifacts, readmeSha256: digest(readmeBytes) };
  const manifestBytes = Buffer.from(`${canonicalizeJson(manifest)}\n`, "utf8");
  writeFileSync(join(output, "manifest.json"), manifestBytes, { flag: "wx", mode: 0o644 });
  writeFileSync(join(output, "README.md"), readmeBytes, { flag: "wx", mode: 0o644 });
  return { schema: "pipeline.audit-pack-build-receipt.v1", status: plan.pack.status, packId: plan.pack.packId, outputPath: resolvedOutputPath, manifestSha256: digest(manifestBytes), artifactCount: artifacts.length, missingEvidence: plan.pack.missingEvidence };
}

export function verifyAuditPack({ repositoryRoot, packPath } = {}) {
  const root = realpathSync(resolve(repositoryRoot ?? ""));
  const local = typeof packPath === "string" && /^scratch\/audit-packs\/[a-z][a-z0-9-]{2,63}$/u.test(packPath);
  const publicMatch = typeof packPath === "string" ? /^specs\/([a-z][a-z0-9-]{2,63})\/evidence\/audit-packs\/([a-z][a-z0-9-]{2,63})$/u.exec(packPath) : null;
  if (!local && !publicMatch) fail("AP-VERIFY-PATH");
  const packRoot = resolve(root, packPath); const rel = relative(root, packRoot);
  if (rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail("AP-VERIFY-PATH");
  const findings = [];
  let manifest;
  try { manifest = parseStrictJson(readFileSync(join(packRoot, "manifest.json"))); }
  catch { return { schema: "pipeline.audit-pack-verification.v1", status: "invalid", findings: ["AP-MANIFEST"] }; }
  if (!exact(manifest, ["schema", "pack", "artifacts", "readmeSha256"]) || manifest.schema !== "pipeline.audit-pack-manifest.v1" || !Array.isArray(manifest.artifacts) || !SHA.test(manifest.readmeSha256 ?? ""))
    return { schema: "pipeline.audit-pack-verification.v1", status: "invalid", findings: ["AP-MANIFEST"] };
  try { if (!planShape({ schema: AUDIT_PACK_PLAN_SCHEMA, status: "preview", pack: manifest.pack, packSha256: canonicalSha256(manifest.pack) })) findings.push("AP-MANIFEST"); }
  catch { findings.push("AP-MANIFEST"); }
  if (findings.length) return { schema: "pipeline.audit-pack-verification.v1", status: "invalid", findings };
  try { if (digest(readFileSync(join(packRoot, "README.md"))) !== manifest.readmeSha256) findings.push("AP-README-DIGEST"); } catch { findings.push("AP-README-MISSING"); }
  if (publicMatch && (manifest.pack?.featureId !== publicMatch[1] || manifest.pack?.packId !== publicMatch[2])) findings.push("AP-PUBLIC-BINDING");
  if (publicMatch && manifest.pack.criticReports.some((entry) => Object.hasOwn(entry, "packetId"))) findings.push("AP-PUBLIC-PRIVATE-FIELD");
  const expectedArtifacts = new Set((manifest.artifacts ?? []).map((entry) => entry.path));
  if (expectedArtifacts.size !== manifest.artifacts?.length || manifest.artifacts?.length !== manifest.pack?.sources?.length) findings.push("AP-ARTIFACT-COVERAGE");
  for (const [index, artifact] of (manifest.artifacts ?? []).entries()) {
    const source = manifest.pack?.sources?.[index];
    if (artifact.sourcePath !== source?.path || artifact.kind !== source?.kind || artifact.sha256 !== source?.sha256) findings.push("AP-ARTIFACT-COVERAGE");
  }
  try {
    const actual = readdirSync(join(packRoot, "artifacts"));
    if (actual.length !== expectedArtifacts.size || actual.some((name) => !expectedArtifacts.has(`artifacts/${name}`))) findings.push("AP-ARTIFACT-COVERAGE");
  } catch { findings.push("AP-ARTIFACT-COVERAGE"); }
  if (publicMatch) {
    try {
      const entries = readdirSync(packRoot);
      if (entries.length !== 3 || entries.some((name) => !["manifest.json", "README.md", "artifacts"].includes(name))) findings.push("AP-PUBLIC-COVERAGE");
    } catch { findings.push("AP-PUBLIC-COVERAGE"); }
  }
  for (const artifact of manifest.artifacts ?? []) {
    if (!exact(artifact, ["path", "sourcePath", "kind", "sha256"]) || !/^artifacts\/[0-9]{3}-[-a-z0-9._]{1,40}$/u.test(artifact.path) || !SHA.test(artifact.sha256 ?? "")) { findings.push("AP-ARTIFACT-SHAPE"); continue; }
    try { if (digest(readFileSync(join(packRoot, artifact.path))) !== artifact.sha256) findings.push(`AP-DIGEST:${artifact.path}`); }
    catch { findings.push(`AP-MISSING:${artifact.path}`); }
  }
  if (Object.hasOwn(manifest.pack, "sbomEvidence") && manifest.pack.sbomEvidence !== null) {
    const sbomEv = manifest.pack.sbomEvidence;
    const recordArtifact = (manifest.artifacts ?? []).find((entry) => entry.kind === "sbom-record" && entry.sourcePath === sbomEv?.path);
    if (!exact(sbomEv, ["path", "sha256", "status", "code", "documents", "verification"])
      || sbomEv.verification !== "canonical-sbom-close-record-verified"
      || !Array.isArray(sbomEv.documents) || !recordArtifact || recordArtifact.sha256 !== sbomEv.sha256) {
      findings.push("AP-SBOM-RECORD");
    } else {
      let record = null;
      try { record = parseStrictJson(readFileSync(join(packRoot, recordArtifact.path))); } catch { record = null; }
      if (!sbomCloseRecordShape(record) || record.status !== sbomEv.status || record.code !== sbomEv.code
        || !Object.values(SBOM_CLOSE_CODES).includes(record.code)
        || JSON.stringify(record.documents) !== JSON.stringify(sbomEv.documents)) {
        findings.push("AP-SBOM-RECORD");
      } else {
        for (const doc of record.documents) {
          const docArtifact = (manifest.artifacts ?? []).find((entry) => entry.kind === "sbom-document" && entry.sourcePath === doc.path);
          if (!docArtifact || docArtifact.sha256 !== doc.sha256 || !SBOM_DOCUMENT_FORMATS.includes(doc.format)) {
            findings.push(`AP-SBOM-DOCUMENT:${doc.format}`);
            continue;
          }
          let payload = null;
          try { payload = parseStrictJson(readFileSync(join(packRoot, docArtifact.path))); } catch { payload = null; }
          if (payload === null || validateSbomPayload(doc.format, payload).valid !== true) findings.push(`AP-SBOM-DOCUMENT:${doc.format}`);
        }
        if (record.status === "overridden") {
          const directory = sbomEv.path.slice(0, sbomEv.path.lastIndexOf("/") + 1);
          const loadPart = (part) => {
            const art = (manifest.artifacts ?? []).find((entry) => entry.kind === "sbom-override" && entry.sourcePath === `${directory}override-${part}.json`);
            try { return art ? parseStrictJson(readFileSync(join(packRoot, art.path))) : null; } catch { return null; }
          };
          if (verifySbomOverrideEvidence({ record, request: loadPart("request"), proof: loadPart("proof") }) !== true) findings.push("AP-SBOM-OVERRIDE");
        }
      }
    }
  }
  if (publicMatch) {
    const paths = ["manifest.json", "README.md", ...(manifest.artifacts ?? []).map((entry) => entry.path)];
    for (const path of paths) {
      const relPath = `${packPath}/${path}`;
      try {
        const physical = physicalFile(root, relPath);
        const committed = git(root, ["show", `HEAD:${relPath}`], null);
        if (digest(readFileSync(physical)) !== digest(committed)) findings.push(`AP-PUBLIC-UNCOMMITTED:${path}`);
      } catch { findings.push(`AP-PUBLIC-UNCOMMITTED:${path}`); }
    }
    try {
      const historicalTree = String(git(root, ["rev-parse", `${manifest.pack.candidate.commit}^{tree}`])).trim();
      if (historicalTree !== manifest.pack.candidate.tree) findings.push("AP-HISTORICAL-CANDIDATE");
    } catch { findings.push("AP-HISTORICAL-CANDIDATE"); }
  }
  return { schema: "pipeline.audit-pack-verification.v1", status: findings.length ? "invalid" : manifest.pack.status, candidate: manifest.pack.candidate, findings, assurance: publicMatch ? "committed-historical-archive-integrity-only" : "internal-digests-only" };
}

function parseCli(argv) {
  const [command, ...rest] = argv;
  if (!new Set(["plan", "build", "publish", "verify"]).has(command) || rest.length % 2 !== 0) fail("AP-ARGUMENT", "Usage: audit-pack.mjs plan|build|publish|verify --request <json>");
  const args = new Map();
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]; const value = rest[index + 1];
    if (!key.startsWith("--") || args.has(key)) fail("AP-ARGUMENT");
    args.set(key, value);
  }
  if (args.size !== 1 || !args.has("--request")) fail("AP-ARGUMENT");
  return { command, requestPath: args.get("--request") };
}
export function main(argv = process.argv.slice(2)) {
  const { command, requestPath } = parseCli(argv);
  const request = parseStrictJson(readFileSync(requestPath));
  if (command === "plan") {
    const baseKeys = ["repositoryRoot", "manifestPath", "packId", "outputPath", "criticPacketIds", "approvalPairs", "verifyEvidencePath"];
    const optKeys = ["securityEvidencePath", "sbomRecordPath"].filter((key) => Object.hasOwn(request ?? {}, key));
    if (!exact(request, [...baseKeys, ...optKeys])) fail("AP-REQUEST");
    return planAuditPack(request);
  }
  if (command === "build") {
    if (!exact(request, ["repositoryRoot", "plan"])) fail("AP-REQUEST");
    return buildAuditPack(request);
  }
  if (command === "publish") {
    if (!exact(request, ["repositoryRoot", "plan", "outputPath"])) fail("AP-REQUEST");
    return buildAuditPack(request);
  }
  if (!exact(request, ["repositoryRoot", "packPath"])) fail("AP-REQUEST");
  return verifyAuditPack(request);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { const result = main(); process.stdout.write(`${JSON.stringify(result)}\n`); if (result?.status === "invalid") process.exitCode = 1; }
  catch (error) { process.stderr.write(`${error.code ?? "AP-FAILED"}: ${error.message}\n`); process.exitCode = 2; }
}
