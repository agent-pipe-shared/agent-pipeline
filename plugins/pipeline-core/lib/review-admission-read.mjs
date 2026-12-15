// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { relative, resolve, join } from "node:path";
import { criticDecisionPathFinding, criticDisposition } from "./critic-skip-decision.mjs";
import { criticDispositionAddendumPath, validateCriticDispositionAddendum } from "./critic-disposition-addendum.mjs";
import { loadResidualAcceptanceDepsForPacket } from "./critic-verify-readiness-read.mjs";
import { DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, LEGACY_DISPATCH_RECORD_SCHEMA, normalizeDispatchRecordPath, validateDispatchRecord, validatePreviousDispatchRecord, validateLegacyDispatchRecord, isSafeTaskId } from "./dispatch-record.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { parseIntegrationTrailerBlock } from "./commit-message-policy.mjs";
import { canonical } from "./po-approval-proof.mjs";
import { verifyAgainstTrustAnchors } from "./critical-human-proof-policy-read.mjs";
import { sha256 } from "./critic-packet-preflight-read.mjs";
import { AGY_HOST_OBSERVED_TRAILER, agyAuthoredRecordBytes } from "./agy-host-observed-receipt.mjs";
import { createPostReviewCarryLookup } from "./critic-dispatch-carry-read.mjs";
import { ABANDONED_V3_OBSERVATION_SCHEMA, ABANDONED_V3_RECOVERY_INDEX_SCHEMA, ABANDONED_V3_TASKS, CRITIC_ADDENDUM_PATTERN, DEFAULT_ABANDONED_V3_RECOVERY_INDEX_PATH, DEFAULT_LEGACY_RECONCILE_INDEX_PATH, DEFAULT_ROOT, DESCENDANT_ROUTE_HINT, DISPATCH_RECORD_PATTERN, EVIDENCE_DIR, LEGACY_RECONCILE_SCHEMA, OID, SCOPE, SHA256, abandonedV3RecordFinding, admittedKindOf, boundCriticReviewFinding, descendantTaskIdsOfDeliveredRecords, digest, digestMatches, exactObject, file, gitIsAncestor, gitIsAtOrBeforeBase, historicalAdmission, legacySchema, live, own, readBoundConsumedCriticReceipt, readCommitChangedPaths, readGit, readHistoricalFreshReviewAdmission, reconciledNoCommitFinding, terminalAuthoredDelivery, unavailable, verifyCandidateDescendsFromRecord } from "./review-admission-read-support-1.mjs";
import { verifyQualityPackageIntegrationPostCommit } from "./review-admission-read-support-2.mjs";

export { ABANDONED_V3_RECOVERY_INDEX_SCHEMA, CVL_OID, DEFAULT_ABANDONED_V3_RECOVERY_INDEX_PATH, DEFAULT_LEGACY_RECONCILE_INDEX_PATH, DEFAULT_ROOT, HISTORICAL_FRESH_REVIEW_REQUEST_SCHEMA, LEGACY_RECONCILE_SCHEMA, OID, PACKET, QUALITY_PACKAGE_COMMIT_AUTHORIZATION_SCHEMA, QUALITY_PACKAGE_POLICY_PATH, RESIDUAL_ACCEPTANCE_BASIS, RESIDUAL_ACCEPTANCE_CLASS_BASIS, ROUTE_NO_OBSERVATION, SCOPE, SHA256, SIGNED_QUALITY_PACKAGE_SCHEMA, abandonedV3RecordFinding, authorizationDirectory, bytesSha256, candidate, context, cvlFail, digest, exact, fail, gitReportedPathIsSamePhysicalPath, hfrDigest, historicalAdmission, isCanonicalPhysicalQualityPackagePath, legacySchema, live, makeHandle, observe, own, physicalQualityPackageFile, qualityPackageIntentSha256, readBoundConsumedCriticReceipt, readCommitChangedPaths, readGit, readHistoricalFreshReviewAdmission, readHistoricalFreshReviewApproval, readSnapshot, receiptModeBitsRefused, reconciledNoCommitFinding, requestFor, residualFindingId, runGit, serialized, sha, sqpFail, sqpOwn, terminalAuthoredDelivery, unavailable } from "./review-admission-read-support-1.mjs";
export { preferOwnRangeCover, verifyResidualAcceptanceOutcome } from "./review-admission-read-support-1.mjs";
export { committedTrustPolicy,directoryHasNoSymlinkAncestors, readExactAuthorization, targetModeFromPatch, validatePackage, verifyQualityPackageIntegrationPostCommit } from "./review-admission-read-support-2.mjs";

function physicalRegularFile(root, path, label) {
  let absolute;
  try { absolute = resolve(root, path); } catch (error) { return { finding: `${label}: path could not be resolved (${error.message})` }; }
  try { normalizeDispatchRecordPath(path, label); }
  catch (error) { return { finding: `${label}: ${error.message}` }; }
  const physicalRoot = realpathSync(resolve(root));
  const rel = relative(physicalRoot, absolute);
  if (rel === "" || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\")) return { finding: `${label}: path escapes repository root` };
  try {
    const info = lstatSync(absolute);
    if (!info.isFile() || info.isSymbolicLink()) return { finding: `${label}: path is not a physical file` };
    const physical = realpathSync(absolute);
    const physicalRel = relative(physicalRoot, physical);
    if (physicalRel === "" || physicalRel === ".." || physicalRel.startsWith("../") || physicalRel.startsWith("..\\")) return { finding: `${label}: physical path escapes repository root` };
    return { bytes: readFileSync(absolute) };
  } catch (error) { return { finding: `${label}: file is missing or unreadable (${error.message})` }; }
}

/**
 * Retire only the two source-bound stale v3 rows after a canonical signed
 * package committed the exact index. The index cannot authorize itself: its
 * owning commit must be an ancestor, its current bytes/mode must match that
 * commit, and the commit's canonical integration trailer must verify against
 * the signed package receipt.
 */
export function readAbandonedV3RecoveryIndex(root, options = {}) {
  const indexPath = options.abandonedV3RecoveryIndexPath ?? DEFAULT_ABANDONED_V3_RECOVERY_INDEX_PATH;
  const entriesByPath = new Map();
  const absolute = resolve(root, indexPath);
  if (!existsSync(absolute)) return { findings: [], entriesByPath, indexPresent: false };
  const findings = [];
  let indexBytes;
  try {
    const file = physicalRegularFile(root, indexPath, "abandoned v3 recovery index");
    if (file.finding) throw new Error(file.finding);
    indexBytes = file.bytes;
  } catch (error) { return { findings: [`${indexPath}: ${error.message}`], entriesByPath, indexPresent: true }; }
  let index;
  try { index = parseStrictJson(indexBytes); }
  catch (error) { return { findings: [`${indexPath}: malformed recovery index (${error.message})`], entriesByPath, indexPresent: true }; }
  try {
    exactObject(index, ["schema", "entries"], "abandoned v3 recovery index");
    if (index.schema !== ABANDONED_V3_RECOVERY_INDEX_SCHEMA) throw new Error(`schema must be ${ABANDONED_V3_RECOVERY_INDEX_SCHEMA}`);
    if (!Array.isArray(index.entries) || index.entries.length !== ABANDONED_V3_TASKS.length) throw new Error("entries must contain exactly the two bounded historical task IDs");
    const observedPaths = new Set();
    for (const [position, entry] of index.entries.entries()) {
      const label = `${indexPath}: entries[${position}]`;
      exactObject(entry, ["taskId", "recordPath", "recordSha256", "recordSchema", "outcome", "candidateCommit", "commits", "disposition", "observationPath", "observationSha256"], label);
      const expectedTaskId = ABANDONED_V3_TASKS[position];
      if (entry.taskId !== expectedTaskId) throw new Error(`${label}.taskId must be ${expectedTaskId} in canonical order`);
      const expectedRecordPath = `evidence/dispatch-record-${expectedTaskId}.json`;
      if (entry.recordPath !== expectedRecordPath || entry.recordSchema !== PREVIOUS_DISPATCH_RECORD_SCHEMA
        || entry.outcome !== "in-progress" || !Array.isArray(entry.commits) || entry.commits.length !== 0
        || entry.disposition !== "abandoned-no-delivery") throw new Error(`${label} is outside the closed zero-commit v3 retirement scope`);
      if (entry.candidateCommit !== null && (typeof entry.candidateCommit !== "string" || !/^[a-f0-9]{40}$/u.test(entry.candidateCommit))) throw new Error(`${label}.candidateCommit is invalid`);
      if ((entry.taskId === "ALF-ADOPTION-PROOF") !== (entry.candidateCommit === null)) throw new Error(`${label}.candidateCommit does not match the exact observed historical row`);
      if (!SHA256.test(entry.recordSha256 ?? "") || !SHA256.test(entry.observationSha256 ?? "")) throw new Error(`${label} digest is invalid`);
      normalizeDispatchRecordPath(entry.observationPath, `${label}.observationPath`);
      if (!/^evidence\/alf-abandoned-v3-recovery-observation\.json$/u.test(entry.observationPath)) throw new Error(`${label}.observationPath is outside the fixed observation path`);
      if (observedPaths.has(entry.recordPath)) throw new Error(`${label}.recordPath duplicates an earlier entry`);
      observedPaths.add(entry.recordPath);
      const observationFile = physicalRegularFile(root, entry.observationPath, `${label}.observationPath`);
      if (observationFile.finding) throw new Error(observationFile.finding);
      if (digestMatches(observationFile.bytes, entry.observationSha256, `${label}.observationSha256`)) throw new Error(`${label}.observationSha256 does not match the observation`);
      const observation = parseStrictJson(observationFile.bytes);
      exactObject(observation, ["schema", "observedAt", "baseHead", "records", "coordinatorQueue", "scope"], `${label}.observation`);
      exactObject(observation.coordinatorQueue, ["observedAt", "dispatchesFound", "taskIds", "scope"], `${label}.observation.coordinatorQueue`);
      if (observation.schema !== ABANDONED_V3_OBSERVATION_SCHEMA || !/^[a-f0-9]{40}$/u.test(observation.baseHead ?? "")
        || !Array.isArray(observation.records) || observation.records.length !== ABANDONED_V3_TASKS.length
        || observation.coordinatorQueue?.dispatchesFound !== false
        || JSON.stringify(observation.coordinatorQueue.taskIds) !== JSON.stringify(ABANDONED_V3_TASKS)
        || observation.coordinatorQueue.scope !== "current coordinator queue snapshot only"
        || observation.scope !== "administrative-retirement-only; no worker-terminal, delivery, completion, or Critic-pass claim") throw new Error(`${label}.observation is not a closed current administrative observation`);
      const observedRecord = observation.records[position];
      exactObject(observedRecord, ["taskId", "recordPath", "recordSha256", "schema", "outcome", "candidateCommit", "commits"], `${label}.observation record`);
      if (observedRecord.taskId !== entry.taskId || observedRecord.recordPath !== entry.recordPath
        || observedRecord.recordSha256 !== entry.recordSha256 || observedRecord.schema !== entry.recordSchema
        || observedRecord.outcome !== entry.outcome || observedRecord.candidateCommit !== entry.candidateCommit
        || JSON.stringify(observedRecord.commits) !== JSON.stringify(entry.commits)) throw new Error(`${label} does not match the durable observation`);
      const recordFile = physicalRegularFile(root, entry.recordPath, `${label}.recordPath`);
      if (recordFile.finding) throw new Error(recordFile.finding);
      if (digestMatches(recordFile.bytes, entry.recordSha256, `${label}.recordSha256`)) throw new Error(`${label}.recordSha256 does not match the current record`);
      const currentRecord = parseStrictJson(recordFile.bytes);
      if (currentRecord?.schema !== PREVIOUS_DISPATCH_RECORD_SCHEMA || currentRecord?.taskId !== entry.taskId
        || currentRecord?.outcome !== "in-progress" || currentRecord?.candidateCommit !== entry.candidateCommit
        || !Array.isArray(currentRecord?.commits) || currentRecord.commits.length !== 0) throw new Error(`${label} current source row is not the exact in-progress zero-commit v3 record`);
      // These two exact SHA-bound historical rows are administratively retired
      // even if their v3 payload contains the known invalid candidate/appliedRow
      // fields. The signed index is the narrow correction boundary; no other
      // malformed record can use this branch.
    }
    const owner = readGit(root, ["log", "-1", "--format=%H", "--", indexPath], options);
    if (!/^[a-f0-9]{40}$/u.test(owner)) throw new Error("index has no unique owning commit");
    readGit(root, ["merge-base", "--is-ancestor", owner, "HEAD"], options);
    const treeEntry = readGit(root, ["ls-tree", owner, "--", indexPath], options);
    const treeMatch = /^(100644|100755) blob ([a-f0-9]{40,64})\t/u.exec(treeEntry);
    const info = lstatSync(absolute);
    const physicalMode = (info.mode & 0o111) ? "100755" : "100644";
    if (!treeMatch || treeMatch[1] !== physicalMode) throw new Error("current index mode differs from its owning commit");
    const committedBytes = (options.readGitBlob ?? ((oid) => execFileSync("git", ["cat-file", "blob", oid], { cwd: root, maxBuffer: 2 * 1024 * 1024 })))(treeMatch[2]);
    if (!Buffer.from(committedBytes).equals(indexBytes)) throw new Error("current index bytes differ from its owning commit");
    const message = readGit(root, ["show", "-s", "--format=%B", owner], options);
    const trailer = parseIntegrationTrailerBlock(message);
    if (!trailer.ok) throw new Error("index owner lacks one canonical signed-package integration trailer");
    const verify = options.verifyQualityPackageIntegrationPostCommit ?? verifyQualityPackageIntegrationPostCommit;
    const proof = verify({ repoRoot: root, commitSha: owner, intentSha256: trailer.intentSha256 });
    if (!proof?.ok || proof.code !== "QUALITY-PACKAGE-INTEGRATION-POSTCOMMIT-VERIFIED") throw new Error("signed quality-package post-commit verification failed");
    for (const entry of index.entries) entriesByPath.set(entry.recordPath, entry);
  } catch (error) { findings.push(`${indexPath}: invalid or unauthorized abandoned-v3 recovery index (${error.message})`); }
  return { findings, entriesByPath, indexPresent: true };
}

/**
 * Load the append-only reconciliation index for old terminal records which
 * truthfully produced no commit. The index is intentionally a byte binding:
 * editing either the historical record or its named successor/evidence makes
 * the corpus fail again rather than silently grandfathering new content.
 */
export function readLegacyDispatchReconcileIndex(root, { indexPath = DEFAULT_LEGACY_RECONCILE_INDEX_PATH } = {}) {
  const findings = [];
  const entriesByPath = new Map();
  const absolute = resolve(root, indexPath);
  if (!existsSync(absolute)) return { findings, entriesByPath, indexPresent: false };
  let index;
  try { index = JSON.parse(readFileSync(absolute, "utf8")); }
  catch (error) { return { findings: [`${indexPath}: could not be read as valid JSON (${error.message})`], entriesByPath, indexPresent: true }; }
  try {
    exactObject(index, ["schema", "entries"], "legacy reconcile index");
    if (index.schema !== LEGACY_RECONCILE_SCHEMA) throw new Error(`legacy reconcile index schema must be ${LEGACY_RECONCILE_SCHEMA}`);
    if (!Array.isArray(index.entries) || index.entries.length === 0 || index.entries.length > 512) throw new Error("legacy reconcile index entries must be a non-empty bounded array");
  } catch (error) { return { findings: [`${indexPath}: invalid legacy reconcile index (${error.message})`], entriesByPath, indexPresent: true }; }
  for (const [position, entry] of index.entries.entries()) {
    const label = `${indexPath}: entries[${position}]`;
    try {
      exactObject(entry, ["recordPath", "recordSha256", "terminalKind", "disposition"], label);
      normalizeDispatchRecordPath(entry.recordPath, `${label}.recordPath`);
      if (!/^evidence\/dispatch-record-.+\.json$/u.test(entry.recordPath)) throw new Error(`${label}.recordPath must name an evidence dispatch record`);
      if (entriesByPath.has(entry.recordPath)) throw new Error(`${label}.recordPath duplicates an earlier reconciliation entry`);
      if (!["read-only", "stopped-without-commit"].includes(entry.terminalKind)) throw new Error(`${label}.terminalKind is invalid`);
      exactObject(entry.disposition, ["kind", "path", "sha256"], `${label}.disposition`);
      if (!["successor", "evidence"].includes(entry.disposition.kind)) throw new Error(`${label}.disposition.kind is invalid`);
      normalizeDispatchRecordPath(entry.disposition.path, `${label}.disposition.path`);
      if (!/^(?:evidence|backlog\/evidence)\//u.test(entry.disposition.path)) throw new Error(`${label}.disposition.path must be under evidence/ or backlog/evidence/`);
      if (entry.disposition.kind === "successor" && !/^evidence\/dispatch-record-.+\.json$/u.test(entry.disposition.path)) throw new Error(`${label}.disposition successor must name an evidence dispatch record`);
      if (!existsSync(resolve(root, entry.recordPath))) {
        continue;
      }
      if (!existsSync(resolve(root, entry.recordPath))) {
        continue;
      }
      const source = physicalRegularFile(root, entry.recordPath, `${label}.recordPath`);
      if (source.finding) throw new Error(source.finding);
      const sourceDigestFinding = digestMatches(source.bytes, entry.recordSha256, `${label}.recordSha256`);
      if (sourceDigestFinding) throw new Error(sourceDigestFinding);
      const target = physicalRegularFile(root, entry.disposition.path, `${label}.disposition.path`);
      if (target.finding) throw new Error(target.finding);
      const targetDigestFinding = digestMatches(target.bytes, entry.disposition.sha256, `${label}.disposition.sha256`);
      if (targetDigestFinding) throw new Error(targetDigestFinding);
      entriesByPath.set(entry.recordPath, entry);
    } catch (error) { findings.push(`${label}: invalid legacy reconciliation (${error.message})`); }
  }
  return { findings, entriesByPath, indexPresent: true };
}

export function walkDispatchRecordsForReview(root, historicalEntries) {
  const findings = [];
  const records = [];
  let entries;
  try { entries = readdirSync(resolve(root, EVIDENCE_DIR), { withFileTypes: true }); }
  catch (error) { return { records, findings: [`${EVIDENCE_DIR} is missing or unreadable: ${error.message}`], filesScanned: 0 }; }
  const names = entries.filter((entry) => entry.isFile() && DISPATCH_RECORD_PATTERN.test(entry.name)).map((entry) => entry.name).sort();
  for (const name of names) {
    const path = `${EVIDENCE_DIR}/${name}`;
    try {
      const historical = historicalEntries.find(entry => entry.path === path);
      if (historical) {
        const source = physicalRegularFile(root, path, path);
        const info = lstatSync(resolve(root, path));
        if (source.finding || info.nlink !== 1 || source.bytes.length !== historical.byteLength
          || (info.mode & 0o777) !== historical.mode || digest(source.bytes) !== historical.sha256) {
          findings.push(`${path}: historical fresh-review inventory drifted`);
        }
        continue; // zero authorship/review coverage; debt remains in the admission report
      }
      const bytes = readFileSync(resolve(root, path));
      records.push({ path, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), record: JSON.parse(bytes.toString("utf8")) });
    }
    catch (error) { findings.push(`${path}: could not be read as valid JSON (${error.message})`); }
  }
  return { records, findings, filesScanned: names.length };
}

export function readCriticDispositionAddenda(root) {
  const findings = [];
  const entriesByPath = new Map();
  let names;
  try { names = readdirSync(resolve(root, EVIDENCE_DIR)).filter((name) => CRITIC_ADDENDUM_PATTERN.test(name)).sort(); }
  catch (error) { return { entriesByPath, findings: [`${EVIDENCE_DIR} is missing or unreadable: ${error.message}`] }; }
  for (const name of names) {
    const path = `${EVIDENCE_DIR}/${name}`;
    const file = physicalRegularFile(root, path, path);
    if (file.finding) { findings.push(file.finding); continue; }
    try {
      const addendum = parseStrictJson(file.bytes);
      if (path !== criticDispositionAddendumPath(addendum.taskId)) throw new TypeError("critic addendum filename does not match taskId");
      if (entriesByPath.has(addendum.recordPath)) throw new TypeError("duplicate critic addendum for dispatch record");
      entriesByPath.set(addendum.recordPath, { path, addendum });
    } catch (error) { findings.push(`${path}: invalid critic addendum (${error.message})`); }
  }
  return { entriesByPath, findings };
}

export function resolvedCriticAddendumFinding(root, entry, addendumEntry, options) {
  try { validateCriticDispositionAddendum(addendumEntry.addendum, { recordPath: entry.path, recordBytes: entry.bytes, record: entry.record }); }
  catch (error) { return `${addendumEntry.path}: ${error.message}`; }
  const evidenceFinding = verifyCriticEvidence(root, addendumEntry.path, addendumEntry.addendum.criticEvidence);
  if (evidenceFinding) return evidenceFinding;
  const reviewFinding = boundCriticReviewFinding(root, addendumEntry.addendum, entry.bytes, options);
  return reviewFinding ? `${addendumEntry.path}: ${reviewFinding}` : null;
}

/**
 * Finding (string) or null for an addendum that is NOT yet on disk: the same evidence and receipt checks the coverage evaluation
 * applies to a published addendum, so the sanctioned writer can refuse an unbound addendum before its exclusive, irreplaceable
 * publication (D212 C). Additive export; shares resolvedCriticAddendumFinding with every other consumer.
 */
export function criticAddendumBindingFinding({ root, addendum, record, recordBytes, options = {} } = {}) {
  const finding = resolvedCriticAddendumFinding(root,
    { path: addendum.recordPath, bytes: recordBytes, record },
    { path: criticDispositionAddendumPath(addendum.taskId), addendum }, options);
  // Only the receipt-identity mismatch gets the hint (the coordinator probes every receipt per record and discards the text of each miss: no git call for those).
  return finding === null ? null : finding.endsWith(RECEIPT_IDENTITY_MISMATCH) ? `${finding}${boundReceiptHint(root, addendum, options)}` : finding;
}

/**
 * C72 W3-K3 (B22): a refusal of an addendum names the consumed receipt of the packet it points at (reviewed candidate and receipt digest), so the digest is not dug out of the lineage files by hand. The binding rule
 * itself is unchanged and shared (a dispatch covered by a split round finalized under another task id binds through that round's receipt when its commit lies in the reviewed range). Empty when no receipt can be read.
 */
const RECEIPT_IDENTITY_MISMATCH = "Critic addendum does not match a passed, consumed, task-bound Critic receipt";
function boundReceiptHint(root, addendum, options) {
  try {
    const readBound = options.readBoundCriticReceipt ?? ((input, deps) => readBoundConsumedCriticReceipt(input, deps));
    const gitCommonDir = resolve(root, readGit(root, ["rev-parse", "--git-common-dir"], options));
    const tree = readGit(root, ["rev-parse", "--verify", `${addendum.reviewCandidateCommit}^{tree}`], options);
    const bound = readBound({ gitCommonDir, criticPacketId: addendum.criticPacketId, candidate: { commit: addendum.reviewCandidateCommit, tree } }, undefined);
    if (typeof bound?.criticReceiptSha256 !== "string" || typeof bound?.critic?.candidate?.commit !== "string") return "";
    return `. The consumed receipt of packet ${addendum.criticPacketId} binds reviewCandidateCommit ${bound.critic.candidate.commit} with criticReceiptSha256 ${bound.criticReceiptSha256}; the addendum of a dispatch covered by that round names exactly these values`;
  } catch { return ""; }
}

/** Single-record readback for authorship consumers; does not waive corpus coverage. */
export function verifyCriticDispositionAddendumForRecord({ root, taskId, record, recordBytes, options = {} } = {}) {
  if (typeof root !== "string" || !Buffer.isBuffer(recordBytes)) {
    return { ok: false, code: "critic-addendum-input" };
  }
  let addendumPath;
  try { addendumPath = criticDispositionAddendumPath(taskId); }
  catch { return { ok: false, code: "critic-addendum-task-invalid" }; }
  if (!existsSync(resolve(root, addendumPath))) return { ok: false, code: "critic-addendum-missing" };
  const file = physicalRegularFile(root, addendumPath, "critic addendum");
  if (!file.bytes) return { ok: false, code: "critic-addendum-unreadable" };
  let addendum;
  try { addendum = parseStrictJson(file.bytes); }
  catch { return { ok: false, code: "critic-addendum-malformed" }; }
  const recordPath = `evidence/dispatch-record-${taskId}.json`;
  const finding = resolvedCriticAddendumFinding(root,
    { path: recordPath, bytes: recordBytes, record },
    { path: addendumPath, addendum }, options);
  return finding ? { ok: false, code: "critic-addendum-invalid" }
    : { ok: true, code: "critic-addendum-bound" };
}

export function verifyCriticEvidence(root, sourcePath, reference) {
  const absolute = resolve(root, reference.path);
  const physicalRoot = realpathSync(resolve(root));
  const rel = relative(physicalRoot, absolute);
  if (rel === "" || rel === ".." || rel.startsWith("../") || rel.startsWith("..\\")) return `${sourcePath}: criticEvidence path escapes repository root`;
  let info;
  let bytes;
  try {
    info = lstatSync(absolute);
    if (!info.isFile() || info.isSymbolicLink()) return `${sourcePath}: criticEvidence path is not a physical file: ${reference.path}`;
    const physicalEvidence = realpathSync(absolute);
    const physicalRel = relative(physicalRoot, physicalEvidence);
    if (physicalRel === "" || physicalRel === ".." || physicalRel.startsWith("../") || physicalRel.startsWith("..\\")) return `${sourcePath}: criticEvidence physical path escapes repository root`;
    bytes = readFileSync(absolute);
  } catch (error) { return `${sourcePath}: criticEvidence is missing or unreadable at ${reference.path} (${error.message})`; }
  const actual = createHash("sha256").update(bytes).digest("hex");
  return actual === reference.sha256 ? null : `${sourcePath}: criticEvidence digest mismatch for ${reference.path}`;
}

/** True when `baseCommit..candidateCommit` contains a Goldfish `Dispatch:` trailer. */
export function hasUnattestedGoldfishCommitInRange(root, baseCommit, candidateCommit, options = {}) {
  if (typeof baseCommit !== "string" || !OID.test(baseCommit) || typeof candidateCommit !== "string" || !OID.test(candidateCommit)) return false;
  try {
    const gitFn = options.readGit ?? readGit;
    if (String(gitFn(root, ["cat-file", "-t", baseCommit], options) ?? "").trim() !== "commit") return false;
    const out = gitFn(root, ["log", "--format=%B", `${baseCommit}..${candidateCommit}`], options);
    return /^Dispatch:\s+\S+\s+\(goldfish\)$/mu.test(String(out ?? ""));
  } catch {
    return false;
  }
}

/**
 * Admit exactly one current dispatch record to independent review without
 * treating any pending Critic disposition as completion. Coverage remains a
 * separate gate: other valid required records are reported as pending, while
 * malformed or stale corpus entries remain blocking.
 */
export function evaluateReviewAdmission(options = {}) {
  const root = options.root ?? DEFAULT_ROOT;
  const historical = historicalAdmission(root, { kind: "admitted-dispatch", taskId: options.taskId,
    baseCommit: options.baseCommit, candidateCommit: options.candidateCommit });
  const result = evaluateReviewAdmissionCore(options, historical?.entries ?? []);
  return { ...result, historicalQualification: historical ? "unknown" : null,
    historicalDebtCount: historical?.entries.length ?? 0,
    ...(historical ? { historicalFreshReview: historicalFreshReviewPacketBinding({repository:root,currentTarget:{kind:"admitted-dispatch",taskId:options.taskId,baseCommit:options.baseCommit,candidateCommit:options.candidateCommit}}) } : {}) };
}

export function evaluateReviewAdmissionCore(options = {}, historicalEntries = [], signedImportAnchor = null) {
  const root = options.root ?? DEFAULT_ROOT;
  const taskId = options.taskId;
  const candidateCommit = options.candidateCommit;
  const readChangedPaths = options.readChangedPaths ?? ((record) => readCommitChangedPaths(root, record.commits));
  const scan = walkDispatchRecordsForReview(root, historicalEntries);
  const reconciliations = readLegacyDispatchReconcileIndex(root, options);
  const abandoned = readAbandonedV3RecoveryIndex(root, options);
  const addenda = readCriticDispositionAddenda(root);
  const findings = [...scan.findings, ...reconciliations.findings, ...abandoned.findings, ...addenda.findings];
  const usedAddenda = new Set();
  let admittedCount = 0;
  let applicableRecordCount = 0;
  let coveredRecordCount = 0;
  let pendingRecordCount = 0;
  let administrativelyRetiredRecordCount = 0;
  const pendingRecordPaths = [];
  let targetRecordCandidateCommit = null;
  let admittedByDescendant = false;
  let admittedRecordKind = null;
  const pendingDeliveredRecords = [];
  if (typeof taskId !== "string" || taskId.trim() === "") findings.push("review admission taskId is required");
  if (typeof candidateCommit !== "string" || !/^[a-f0-9]{40}$/u.test(candidateCommit)) findings.push("review admission candidateCommit must be a full lowercase Git SHA");

  for (const entry of scan.records) {
    const { path, record } = entry;
    const retirement = abandoned.entriesByPath.get(path);
    if (retirement) {
      const retirementFinding = abandonedV3RecordFinding(entry, retirement);
      if (retirementFinding) findings.push(retirementFinding);
      else { administrativelyRetiredRecordCount += 1; continue; }
    }
    const reconciliation = reconciliations.entriesByPath.get(path);
    if (reconciliation) {
      if (record?.schema === DISPATCH_RECORD_SCHEMA) {
        findings.push(`${path}: a v4 record cannot be removed from review admission by the historical no-commit reconciliation index`);
        continue;
      }
      const reconciliationFinding = reconciledNoCommitFinding(record, reconciliation);
      if (reconciliationFinding) findings.push(`${path}: ${reconciliationFinding}`);
      continue;
    }
    if (legacySchema(record)) {
      if (record?.schema === LEGACY_DISPATCH_RECORD_SCHEMA) {
        try { validateLegacyDispatchRecord(record); } catch (error) { findings.push(`${path}: invalid legacy v2 record (${error.message})`); }
      }
      continue;
    }
    const isV4 = record?.schema === DISPATCH_RECORD_SCHEMA;
    const isV3 = record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA;
    if (!isV3 && !isV4) {
      findings.push(`${path}: unsupported dispatch record schema ${JSON.stringify(record?.schema)}`);
      continue;
    }
    applicableRecordCount += 1;
    try { isV4 ? validateDispatchRecord(record) : validatePreviousDispatchRecord(record); }
    catch (error) { findings.push(`${path}: invalid ${isV4 ? "v4" : "v3"} dispatch record (${error.message})`); continue; }
    const disposition = criticDisposition(record);
    const addendum = addenda.entriesByPath.get(path);
    if (addendum && disposition !== "required") {
      findings.push(`${addendum.path}: critic addendum is only valid for a required dispatch record`);
      usedAddenda.add(path);
    }
    if (disposition === "required") {
      // An addendum resolves the round it was written for. For the requested task at another review candidate it is an
      // EARLIER round's resolution: it is still validated, but it must not shadow this round's exact/descendant admission
      // (AGY run 3, R2: a second round of the same task was refused with no admitted record).
      const earlierRoundAddendum = addendum !== undefined && record.taskId === taskId
        && addendum.addendum?.reviewCandidateCommit !== candidateCommit;
      if (addendum) {
        usedAddenda.add(path);
        const addendumFinding = resolvedCriticAddendumFinding(root, entry, addendum, options);
        if (addendumFinding) findings.push(addendumFinding);
        else if (!earlierRoundAddendum) coveredRecordCount += 1;
      }
      if (addendum && !earlierRoundAddendum) {
        // resolved for exactly this review candidate
      } else if (record.taskId === taskId && record.candidateCommit === candidateCommit && isV4
        && !["authored-commit", "orchestrator-attested"].includes(record.outcomeClassification.kind)) {
        targetRecordCandidateCommit = record.candidateCommit;
        findings.push(`${path}: a v4 ${record.outcomeClassification.kind} record does not deliver an authored commit and cannot admit a review at its candidate`);
      } else if (record.taskId === taskId && record.candidateCommit === candidateCommit) {
        targetRecordCandidateCommit = record.candidateCommit;
        admittedCount += 1;
        admittedRecordKind = admittedKindOf(record);
      } else if (record.taskId === taskId && terminalAuthoredDelivery(record)) {
        targetRecordCandidateCommit = record.candidateCommit;
        const ancestry = verifyCandidateDescendsFromRecord(root, record.candidateCommit, candidateCommit, options);
        if (ancestry.ok) { admittedCount += 1; admittedByDescendant = true; admittedRecordKind = admittedKindOf(record); }
        else if (ancestry.finding) findings.push(`${path}: ${ancestry.finding}`);
        else findings.push(`${path}: requested review candidate is not a descendant of the record's original candidateCommit`);
      } else if (record.taskId === taskId) {
        targetRecordCandidateCommit = record.candidateCommit;
        findings.push(`${path}: candidate mismatch is not an exact match or a delivered authored record ancestor`);
      } else {
        pendingRecordCount += 1;
        pendingRecordPaths.push(path);
        if (terminalAuthoredDelivery(record)) pendingDeliveredRecords.push(record);
      }
      continue;
    }
    if (disposition === "skipped") {
      try {
        const pathFinding = criticDecisionPathFinding(record.criticSkip, readChangedPaths(record));
        if (pathFinding) findings.push(`${path}: ${pathFinding.reason}`);
        else coveredRecordCount += 1;
      } catch (error) { findings.push(`${path}: actual changed paths could not be derived (${error.message})`); }
      continue;
    }
    if (disposition === "evidenced") {
      const evidenceFinding = verifyCriticEvidence(root, path, record.criticEvidence);
      if (evidenceFinding) findings.push(evidenceFinding);
      else coveredRecordCount += 1;
      continue;
    }
    findings.push(`${path}: requires exactly one Critic disposition`);
  }
  for (const [path, addendum] of addenda.entriesByPath) if (!usedAddenda.has(path)) findings.push(`${addendum.path}: orphan critic addendum has no applicable pending record`);
  if (signedImportAnchor !== null) admittedCount = 1;
  let miniDirectHint = "";
  if (admittedCount === 0 && findings.length === 0) {
    const priorRecordsCovered = applicableRecordCount === 0
      || pendingRecordCount === 0
      || evaluateRepositoryCriticSkipCoverage({
        root,
        readChangedPaths: options.readChangedPaths,
        gitRead: options.gitRead,
        readBoundCriticReceipt: options.readBoundCriticReceipt,
        loadResidualDeps: options.loadResidualDeps,
      }).ok === true;
    if (priorRecordsCovered) {
      let state = null;
      for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
        const candidatePath = join(root, rel);
        if (!existsSync(candidatePath)) continue;
        try {
          const parsed = JSON.parse(readFileSync(candidatePath, "utf8"));
          if (parsed?.planApproved === true
            && parsed?.planSubmission?.profile === "mini"
            && typeof parsed?.activeFeature?.id === "string"
            && parsed.activeFeature.id !== "") {
            state = parsed;
            break;
          }
        } catch { /* try next state candidate */ }
      }
      if (state !== null && isSafeTaskId(taskId)
        && !hasUnattestedGoldfishCommitInRange(root, options.baseCommit, candidateCommit, options)) {
        const expectedMiniDirectTaskId = `mini-direct-${state.activeFeature.id}`;
        if (applicableRecordCount > 0 && taskId !== expectedMiniDirectTaskId) {
          miniDirectHint = `; for direct mini implementation without Goldfish slices, omit --task-id or pass --task-id ${expectedMiniDirectTaskId}`;
        } else {
          try {
            const verified = (options.readGit ?? readGit)(root, ["rev-parse", "--verify", `${candidateCommit}^{commit}`], options);
            if (typeof verified === "string" && verified.trim() !== "") {
              admittedCount = 1;
              admittedRecordKind = "mini-direct-candidate";
            }
          } catch { /* commit is not a real commit in root */ }
        }
      }
    }
  }
  if (admittedCount !== 1) {
    const descendantTaskIds = admittedCount === 0 ? descendantTaskIdsOfDeliveredRecords(root, pendingDeliveredRecords, candidateCommit, options) : [];
    const missingRecordHint = admittedCount === 0
      ? `; ${DESCENDANT_ROUTE_HINT}${descendantTaskIds.length === 0 ? "" : ` This candidate descends from the delivered record of task id ${descendantTaskIds.join(", ")}: use that task id for this round.`} Otherwise the expected record is evidence/dispatch-record-${taskId}.json, which the host writes at the end of a foreground goldfish dispatch (host commit) and which cannot be authored by hand; a background dispatch leaves none of that kind, and its sanctioned route is the Git-verified orchestrator-attested record written by node plugins/pipeline-core/scripts/dispatch-record-write.mjs --repo-root . --attested-request <request.json>, admitted as weaker assurance than a host-observed record (for a runner other than claude the record also labels its model declared-unobserved: the briefing's declaration, never an observation, and the briefing must be the file dispatch-briefing.mjs wrote, whose allowedPaths are exact files); a range with no dispatch history is reconstructed from the briefing, the hand-back and the Dispatch-trailered commits through that request (item pipeline.critic-admission-requires-a-dispatch-record-a-project-cannot-have)`
      : "";
    findings.push(`review admission requires exactly one matching target for ${taskId}@${candidateCommit}; found ${admittedCount}${missingRecordHint}${miniDirectHint}`);
  }
  const ok = findings.length === 0 && admittedCount === 1;
  return { ok, finding: !ok, taskId, candidateCommit, admittedCount, applicableRecordCount, coveredRecordCount,
    pendingRecordCount, pendingRecordPaths, administrativelyRetiredRecordCount, targetRecordCandidateCommit,
    admittedByDescendant, admittedRecordKind: admittedCount === 1 ? admittedRecordKind : null,
    assurance: admittedCount === 1 && admittedRecordKind === "orchestrator-attested" ? "orchestrator-attested" : null,
    readFindings: findings };
}

/** Internal source observer seam: cloned/serialized caller objects are rejected. */
export function historicalFreshReviewCaptureFacts({repository,inventoryHandle}={}){
  const {snapshot}=live(inventoryHandle,repository);
  return {target:structuredClone(snapshot.target),entries:structuredClone(snapshot.entries)};
}

export function historicalFreshReviewPacketBinding({repository,currentTarget}={}){
  const approval=readHistoricalFreshReviewAdmission({repository,currentTarget});
  if(approval.status!=='authorized')return null;
  return {schema:'pipeline.historical-fresh-review-packet-binding.v1',sourceRepository:approval.sourceRepository,repositoryFingerprint:approval.repositoryFingerprint,inventorySha256:approval.inventorySha256,authoritySha256:approval.authoritySha256,basis:approval.basis,scope:SCOPE,qualification:'unknown',target:approval.target};
}

export function revalidateHistoricalFreshReviewPacketBinding(binding){
  try{
    if(!own(binding,['schema','sourceRepository','repositoryFingerprint','inventorySha256','authoritySha256','basis','scope','qualification','target'])||binding.schema!=='pipeline.historical-fresh-review-packet-binding.v1'||binding.scope!==SCOPE||binding.qualification!=='unknown')return false;
    const {kind,taskId,baseCommit,candidateCommit}=binding.target;
    return canonical(historicalFreshReviewPacketBinding({repository:binding.sourceRepository,currentTarget:{kind,taskId,baseCommit,candidateCommit}}))===canonical(binding);
  }catch{return false;}
}

export function walkDispatchRecords(root) {
  return walkDispatchRecordsForReview(root, []);
}

export function evaluateRepositoryCriticSkipCoverage(options = {}) {
  const root = options.root ?? DEFAULT_ROOT;
  const readChangedPaths = options.readChangedPaths ?? ((record) => readCommitChangedPaths(root, record.commits));
  const scan = walkDispatchRecords(root);
  const reconciliations = readLegacyDispatchReconcileIndex(root, options);
  const abandoned = readAbandonedV3RecoveryIndex(root, options);
  const addenda = readCriticDispositionAddenda(root);
  const findings = [...scan.findings, ...reconciliations.findings, ...abandoned.findings, ...addenda.findings];
  const usedAddenda = new Set();
  let applicableRecordCount = 0;
  let legacyRecordCount = 0;
  let skipRecordCount = 0;
  let requiredRecordCount = 0;
  let criticEvidenceRecordCount = 0;
  let carriedForwardRecordCount = 0;
  const carriedPackets = new Set();
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const defaultGitRead = options.gitRead ?? ((args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024, env: gitEnv }).trim());
  const carryLookup = createPostReviewCarryLookup({
    root, gitRead: defaultGitRead, gitIsAncestor, gitIsAtOrBeforeBase,
    readBound: options.readBoundCriticReceipt ?? ((input, deps) => readBoundConsumedCriticReceipt(input, deps)),
    loadResidualDeps: options.loadResidualDeps ?? ((input) => loadResidualAcceptanceDepsForPacket(input)),
  });
  let reconciledLegacyRecordCount = 0;
  let administrativelyRetiredRecordCount = 0;
  // Optional scope: only records belonging to one of these ids (`sliceId ?? taskId`) are evaluated.
  // Without it behaviour and every count are unchanged. `requiredTaskIds` is only reported when scoped.
  const scope = options.taskIds === undefined ? null : new Set(options.taskIds);
  const requiredTaskIds = new Set();
  for (const entry of scan.records) {
    const { path, record } = entry;
    if (scope !== null) {
      const owner = typeof record?.sliceId === "string" ? record.sliceId : record?.taskId;
      if (!scope.has(owner)) { usedAddenda.add(path); continue; }
    }
    const retirement = abandoned.entriesByPath.get(path);
    if (retirement) {
      const retirementFinding = abandonedV3RecordFinding(entry, retirement);
      if (retirementFinding) findings.push(retirementFinding);
      else { administrativelyRetiredRecordCount += 1; continue; }
    }
    const reconciliation = reconciliations.entriesByPath.get(path);
    if (reconciliation) {
      if (record?.schema === DISPATCH_RECORD_SCHEMA) {
        findings.push(`${path}: a v4 record cannot be removed from coverage by the historical no-commit reconciliation index`);
        continue;
      }
      const reconciliationFinding = reconciledNoCommitFinding(record, reconciliation);
      if (reconciliationFinding) findings.push(`${path}: ${reconciliationFinding}`);
      else { legacyRecordCount += 1; reconciledLegacyRecordCount += 1; }
      continue;
    }
    if (legacySchema(record)) {
      legacyRecordCount += 1;
      if (record?.schema === LEGACY_DISPATCH_RECORD_SCHEMA) {
        try { validateLegacyDispatchRecord(record); } catch (error) { findings.push(`${path}: invalid legacy v2 record (${error.message})`); }
      }
      continue;
    }
    const isV4 = record?.schema === DISPATCH_RECORD_SCHEMA;
    const isV3 = record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA;
    if (!isV3 && !isV4) {
      findings.push(`${path}: unsupported dispatch record schema ${JSON.stringify(record?.schema)}`);
      continue;
    }
    applicableRecordCount += 1;
    try { isV4 ? validateDispatchRecord(record) : validatePreviousDispatchRecord(record); }
    catch (error) { findings.push(`${path}: invalid ${isV4 ? "v4" : "v3"} dispatch record (${error.message})`); continue; }
    const disposition = criticDisposition(record);
    const addendum = addenda.entriesByPath.get(path);
    if (addendum && disposition !== "required") {
      findings.push(`${addendum.path}: critic addendum is only valid for a required dispatch record`);
      usedAddenda.add(path);
    }
    if (disposition === "skipped") {
      try {
        const pathFinding = criticDecisionPathFinding(record.criticSkip, readChangedPaths(record));
        if (pathFinding) findings.push(`${path}: ${pathFinding.reason}`);
        else skipRecordCount += 1;
      } catch (error) {
        findings.push(`${path}: actual changed paths could not be derived (${error.message})`);
      }
      continue;
    }
    if (disposition === "required") {
      if (addendum) {
        usedAddenda.add(path);
        const addendumFinding = resolvedCriticAddendumFinding(root, entry, addendum, options);
        if (addendumFinding) { requiredRecordCount += 1; requiredTaskIds.add(record.taskId); findings.push(addendumFinding); }
        else criticEvidenceRecordCount += 1;
      } else {
        const portable = isV4 && record.runner === "antigravity"
          && record.outcomeClassification?.kind === "authored-commit"
          && record.commits.length === 1
          ? readPortableAgyAuthorshipExport({ root, taskId: record.taskId,
            commit: record.commits[0], record }) : null;
        if (portable?.ok && portable.authority === "host-observed-portable") {
          criticEvidenceRecordCount += 1;
        } else {
          const carried = portable && portable.code !== "agy-export-missing" ? null : carryLookup(record);
          if (carried !== null) {
            criticEvidenceRecordCount += 1;
            carriedForwardRecordCount += 1;
            carriedPackets.add(carried.criticPacketId);
          } else {
            requiredRecordCount += 1;
            requiredTaskIds.add(record.taskId);
            findings.push(portable && portable.code !== "agy-export-missing"
              ? `${path}: signed portable Agy export is invalid (${portable.code})`
              : `${path}: Critic is required by ${record.criticRequired.appliedRow}; task/candidate/digest-bound criticEvidence is missing`);
          }
        }
      }
      continue;
    }
    if (disposition === "evidenced") {
      const evidenceFinding = verifyCriticEvidence(root, path, record.criticEvidence);
      if (evidenceFinding) findings.push(evidenceFinding);
      else criticEvidenceRecordCount += 1;
      continue;
    }
    findings.push(`${path}: requires exactly one Critic disposition`);
  }
  for (const [path, addendum] of addenda.entriesByPath) if (!usedAddenda.has(path)) findings.push(`${addendum.path}: orphan critic addendum has no applicable pending record`);
  const uncoveredRecordCount = applicableRecordCount - skipRecordCount - criticEvidenceRecordCount;
  const ok = findings.length === 0 && uncoveredRecordCount === 0;
  return {
    ok,
    finding: !ok,
    reason: ok
      ? `${skipRecordCount} skipped and ${criticEvidenceRecordCount} evidenced v3/v4 dispatch record(s)${carriedForwardRecordCount > 0 ? ` (${carriedForwardRecordCount} carried over administration/documentation paths from Critic packet ${[...carriedPackets].join(", ")})` : ""}; ${legacyRecordCount} pre-cutover record(s) preserved as legacy (${reconciledLegacyRecordCount} byte-bound no-commit reconciliation(s))`
      : findings.length > 0
        ? `${findings.length} dispatch/evidence validation finding(s); ${uncoveredRecordCount} applicable v3/v4 record(s) remain uncovered`
        : `${uncoveredRecordCount} of ${applicableRecordCount} applicable v3/v4 dispatch record(s) lack a valid per-record Critic disposition`,
    dispatchedWorkCount: applicableRecordCount,
    applicableRecordCount,
    legacyRecordCount,
    criticArtifactCount: criticEvidenceRecordCount,
    criticEvidenceRecordCount,
    ...(carriedForwardRecordCount > 0 ? { carriedForwardRecordCount } : {}),
    requiredRecordCount,
    skipRecordCount,
    reconciledLegacyRecordCount,
    administrativelyRetiredRecordCount,
    readFindings: findings,
    ...(scope === null ? {} : { requiredTaskIds: [...requiredTaskIds].sort() }),
  };
}

// Read-only copy of the coverage advisory readers of scripts/dispatch-record-write.mjs (that script is outside the write scope of the
// slice that introduced this module and also carries the dispatch-record writers). Follow-up: have the script import these.
function advisoryFail(code, message) { const error = new Error(message); error.code = code; throw error; }

function physicalRoot(path) {
  const absolute = resolve(path);
  const info = lstatSync(absolute);
  if (!info.isDirectory() || info.isSymbolicLink()) advisoryFail("repo-root", "repository root is not a physical directory");
  return realpathSync(absolute);
}

export const CRITIC_COVERAGE_ADVISORY_SCHEMA = "pipeline.critic-coverage-advisory.v1";

/** The one spelling of the command that publishes the addendum; the feature close (close-coordinator.mjs) and the close-feature skill name the same command. */
export const CRITIC_ADDENDUM_COMMAND = "node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>";

const COVERAGE_LISTING_CAP = 25;

function reachableCommits(root, range) {
  if (range === null) return null;
  const base = range.base ?? null;
  for (const ref of [base, range.head]) {
    if (ref !== null && (typeof ref !== "string" || ref === "" || ref.startsWith("-") || /[\s\0]/u.test(ref))) throw new Error("the review range must name plain git refs");
  }
  const output = execFileSync("git", ["-C", root, "rev-list", base === null ? range.head : `${base}..${range.head}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return new Set(output.split("\n").filter(Boolean));
}

/**
 * D212 (N33 D): the Critic-required v3/v4 dispatch records that the shared coverage evaluation (check-critic-skip-coverage.mjs
 * `evaluateRepositoryCriticSkipCoverage`, scoped by task id exactly as the feature close scopes it) reports without covering Critic
 * evidence. This function only chooses WHICH records to ask about (optionally those whose candidate commit lies in `range`, the git
 * half-open set (base, head], or the whole history up to head when base is null); the coverage rule itself is not reimplemented.
 * Never throws: a failure is returned as `unavailable`. `coverageOptions` is the injection seam the coverage evaluation already has.
 */
export function listUncoveredCriticRecords({ root, range = null, taskIds, coverageOptions = {} } = {}) {
  try {
    const physical = physicalRoot(root);
    const members = reachableCommits(physical, range);
    const candidates = walkDispatchRecords(physical).records.filter(({ record }) => (record?.schema === DISPATCH_RECORD_SCHEMA || record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA)
      && criticDisposition(record) === "required"
      && (taskIds === undefined || taskIds.includes(record.taskId))
      && (members === null || (typeof record.candidateCommit === "string" && members.has(record.candidateCommit))));
    if (candidates.length === 0) return { records: [], totalCount: 0, unavailable: null };
    const owners = [...new Set(candidates.map(({ record }) => (typeof record.sliceId === "string" ? record.sliceId : record.taskId)))];
    const open = new Set(evaluateRepositoryCriticSkipCoverage({ ...coverageOptions, root: physical, taskIds: owners }).requiredTaskIds);
    const uncovered = candidates.filter(({ record }) => open.has(record.taskId))
      .map(({ path, sha256, record }) => ({ taskId: record.taskId, recordPath: path, recordSha256: sha256, candidateCommit: record.candidateCommit, appliedRow: record.criticRequired?.appliedRow ?? null }))
      .sort((left, right) => (left.recordPath < right.recordPath ? -1 : left.recordPath > right.recordPath ? 1 : 0));
    return { records: uncovered.slice(0, COVERAGE_LISTING_CAP), totalCount: uncovered.length, unavailable: null };
  } catch (error) {
    return { records: [], totalCount: 0, unavailable: `the Critic coverage evaluation could not run (${String(error?.message ?? error).split("\n")[0].slice(0, 200)})` };
  }
}

/**
 * The typed, plain-JSON advisory every runner reads the same way (writer result, Critic preflight output, push-init result), or null
 * when there is nothing to say. Advisory by construction: it carries no refusal, and the feature close
 * (CLOSE-CRITIC-EVIDENCE-MISSING) stays the one refusing gate.
 */
export function criticCoverageAdvisory({ records = [], totalCount = records.length, unavailable = null } = {}) {
  if (typeof unavailable === "string") {
    return { schema: CRITIC_COVERAGE_ADVISORY_SCHEMA, code: "CRITIC-COVERAGE-UNAVAILABLE", severity: "advisory", message: unavailable,
      line: `Critic coverage could not be checked early: ${unavailable}; the feature close still refuses a Critic-required record without covering evidence (CLOSE-CRITIC-EVIDENCE-MISSING).` };
  }
  if (!Array.isArray(records) || records.length === 0) return null;
  const nextStep = `a passed, consumed Critic receipt must cover each record (the receipt of its own task id, or a Critic course whose reviewed range contains its commit, or the last round of a registered Critic course whose rounds together contain its commit; a failed receipt never binds without a PO residual acceptance, which a course closed that way carries; run the Critic dispatch when none does). Do not build the addenda by hand now: the feature close writes the byte-bound addendum of every record exactly one consumed receipt covers and stops once with CLOSE-CRITIC-ADDENDA-WRITTEN, naming the one evidence-only commit. Only a record it cannot derive stays refused with CLOSE-CRITIC-EVIDENCE-MISSING; for that record write it with ${CRITIC_ADDENDUM_COMMAND} (the request file is the pipeline.critic-disposition-addendum.v1 object; see the close-feature skill). This notice itself refuses nothing`;
  const named = records.map((entry) => `${entry.recordPath} (${entry.appliedRow ?? "Critic required"}, commit ${String(entry.candidateCommit).slice(0, 12)})`).join(", ");
  const omitted = totalCount > records.length ? ` and ${totalCount - records.length} more` : "";
  return { schema: CRITIC_COVERAGE_ADVISORY_SCHEMA, code: "CRITIC-COVERAGE-PENDING", severity: "advisory", totalCount, records, command: CRITIC_ADDENDUM_COMMAND, nextStep,
    line: `Critic evidence is still missing for ${totalCount} Critic-required dispatch record(s): ${named}${omitted}. Next: ${nextStep}.` };
}

/** Git's ambient repository/index controls must not redirect the pinned root. */
export function agyHostGitEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !/^GIT_/iu.test(key)));
}

export const PORTABLE_AGY_AUTHORSHIP_EXPORT_SCHEMA = "pipeline.portable-agy-authorship-export.v1";

export const PORTABLE_AGY_AUTHORSHIP_SUBJECT_SCHEMA = "pipeline.portable-agy-authorship-subject.v1";

export const PORTABLE_AGY_AUTHORSHIP_INTENT_SCHEMA = "pipeline.portable-agy-authorship-intent.v1";

export const PORTABLE_AGY_AUTHORSHIP_EXPORT_DIRECTORY = "project/agy-authorship-exports";

const TRUST_PATH = "project/critical-human-proof.json";

const AGY_SHA = /^[a-f0-9]{64}$/u;

const AGY_OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export const agyExact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const agySha256 = (value) => createHash("sha256").update(value).digest("hex");

const agyDigest = (value) => agySha256(canonical(value));

export const agyFail = (code) => ({ ok: false, code });

export function portableAgyAuthorshipExportPath(taskId) {
  if (!isSafeTaskId(taskId)) throw new TypeError("portable Agy export task id is unsafe");
  return `${PORTABLE_AGY_AUTHORSHIP_EXPORT_DIRECTORY}/${taskId}.json`;
}

export function validSubject(subject) {
  if (!agyExact(subject, ["schema", "purpose", "taskId", "runner", "model", "effort", "candidateCommit",
    "authoredCommit", "authoredTree", "parentCommit", "changedPaths", "routePolicySha256",
    "consentSubjectSha256", "consentRecordSha256", "resultSha256", "reportSha256",
    "recordSha256", "hostReceiptSha256", "localVerdict"])
    || subject.schema !== PORTABLE_AGY_AUTHORSHIP_SUBJECT_SCHEMA
    || subject.purpose !== "portable-agy-authorship" || subject.runner !== "antigravity"
    || subject.localVerdict !== "bound" || !isSafeTaskId(subject.taskId)
    || typeof subject.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(subject.model)
    || typeof subject.effort !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(subject.effort)
    || ![subject.candidateCommit, subject.authoredCommit, subject.authoredTree, subject.parentCommit].every((v) => AGY_OID.test(v ?? ""))
    || subject.candidateCommit !== subject.parentCommit || subject.authoredCommit === subject.parentCommit
    || ![subject.routePolicySha256, subject.consentSubjectSha256, subject.consentRecordSha256,
      subject.resultSha256, subject.reportSha256, subject.recordSha256, subject.hostReceiptSha256]
      .every((v) => AGY_SHA.test(v ?? ""))) return false;
  const paths = subject.changedPaths;
  return Array.isArray(paths) && paths.length > 0 && paths.length <= 64
    && paths.every((path) => typeof path === "string" && path.length > 0
      && !path.startsWith("/") && !path.includes("\\")
      && !path.split("/").some((part) => !part || part === "." || part === ".."))
    && paths.every((path, index) => index === 0 || paths[index - 1] < path);
}

export function portableAgyAuthorshipIntent(subject) {
  if (!validSubject(subject)) throw new TypeError("portable Agy subject is invalid");
  const value = { schema: PORTABLE_AGY_AUTHORSHIP_INTENT_SCHEMA,
    kind: "agy-authorship-export", decision: "approve", purpose: subject.purpose,
    taskId: subject.taskId,
    candidate: { commit: subject.authoredCommit, tree: subject.authoredTree },
    subjectSha256: agyDigest(subject) };
  return { value, sha256: agyDigest(value) };
}

export function verifyPortableAgyAuthorshipExport({ exportRecord, taskId, commit, tree, parent,
  changedPaths, trustAnchors } = {}) {
  if (!agyExact(exportRecord, ["schema", "subject", "approvalIntent", "proof"])
    || exportRecord.schema !== PORTABLE_AGY_AUTHORSHIP_EXPORT_SCHEMA
    || !validSubject(exportRecord.subject) || exportRecord.subject.taskId !== taskId
    || exportRecord.subject.authoredCommit !== commit || exportRecord.subject.authoredTree !== tree
    || exportRecord.subject.parentCommit !== parent
    || canonical(exportRecord.subject.changedPaths) !== canonical(changedPaths)) return agyFail("agy-export-shape-or-git-binding");
  if (!Array.isArray(trustAnchors) || trustAnchors.length === 0) return agyFail("agy-export-trust-anchor-missing");
  const expected = portableAgyAuthorshipIntent(exportRecord.subject);
  if (!agyExact(exportRecord.approvalIntent, ["value", "sha256"])
    || canonical(exportRecord.approvalIntent) !== canonical(expected)) return agyFail("agy-export-intent-mismatch");
  const checked = verifyAgainstTrustAnchors({ intent: expected, anchors: trustAnchors,
    proof: exportRecord.proof });
  return checked.verified ? { ok: true, code: "agy-export-signature-verified",
    authority: "host-observed-portable", signer: checked.signer } : agyFail(checked.code);
}

function agyGit(root, args, encoding = "utf8") {
  return execFileSync("git", ["-C", root, ...args], { encoding, timeout: 10_000,
    maxBuffer: 1024 * 1024,
    env: { ...agyHostGitEnvironment(), GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1" },
    stdio: ["ignore", "pipe", "ignore"] });
}

/** Physical, agyExact-HEAD clone reader; a missing export is not an authorship FAIL. */
export function readPortableAgyAuthorshipExport({ root, taskId, commit, record } = {}) {
  let path;
  try { path = portableAgyAuthorshipExportPath(taskId); }
  catch { return agyFail("agy-export-task-invalid"); }
  if (typeof root !== "string" || !AGY_OID.test(commit ?? "")) return agyFail("agy-export-input");
  let base;
  try { base = realpathSync(resolve(root)); }
  catch { return agyFail("agy-export-root-unavailable"); }
  let target = base;
  try {
    for (const segment of path.split("/")) {
      target = join(target, segment);
      const stat = lstatSync(target);
      if (stat.isSymbolicLink()) return agyFail("agy-export-path-alias");
    }
  } catch (error) {
    return agyFail(error?.code === "ENOENT" ? "agy-export-missing" : "agy-export-path-unreadable");
  }
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.size < 1 || stat.size > 128 * 1024) return agyFail("agy-export-file-invalid");
    const bytes = readFileSync(target);
    if (!bytes.equals(agyGit(base, ["show", `HEAD:${path}`], null))) return agyFail("agy-export-committed-bytes-differ");
    const exportRecord = JSON.parse(bytes.toString("utf8"));
    if (!bytes.equals(Buffer.from(`${canonical(exportRecord)}\n`, "utf8"))) return agyFail("agy-export-canonical-bytes-differ");
    if (record !== undefined) {
      const subject = exportRecord.subject;
      const recordPath = `evidence/dispatch-record-${taskId}.json`;
      const evidence = join(base, "evidence");
      const physical = join(evidence, `dispatch-record-${taskId}.json`);
      const expected = agyAuthoredRecordBytes(record);
      const evidenceStat = lstatSync(evidence);
      const recordStat = lstatSync(physical);
      if (!evidenceStat.isDirectory() || evidenceStat.isSymbolicLink()
        || !recordStat.isFile() || recordStat.isSymbolicLink()
        || recordStat.size !== expected.length || !readFileSync(physical).equals(expected)
        || !agyGit(base, ["show", `HEAD:${recordPath}`], null).equals(expected)
        || subject?.recordSha256 !== agySha256(expected)
        || record.schema !== "pipeline.dispatch-record.v4"
        || record.outcomeClassification?.kind !== "authored-commit"
        || record.runner !== subject.runner || record.taskId !== taskId
        || record.model !== subject.model || record.effort !== subject.effort
        || record.rulesetSha !== subject.routePolicySha256
        || record.candidateCommit !== commit
        || !Array.isArray(record.commits) || record.commits.length !== 1
        || record.commits[0] !== commit
        || typeof record.report?.text !== "string"
        || record.resultSha256 !== agySha256(record.report.text)
        || subject.reportSha256 !== record.resultSha256) {
        return agyFail("agy-export-record-binding-failed");
      }
    }
    const tree = String(agyGit(base, ["rev-parse", `${commit}^{tree}`])).trim();
    const parent = String(agyGit(base, ["rev-parse", `${commit}^`])).trim();
    const changedPaths = agyGit(base, ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", commit])
      .split("\0").filter(Boolean).sort();
    agyGit(base, ["merge-base", "--is-ancestor", commit, "HEAD"]);
    const message = agyGit(base, ["show", "-s", "--format=%B", commit]);
    const lines = message.trimEnd().split(/\r?\n/u);
    if (canonical(lines.slice(-3)) !== canonical([
      `Dispatch: ${taskId} (goldfish)`, AGY_HOST_OBSERVED_TRAILER, "AI-Assisted: true",
    ]) || lines.filter((line) => line === `Dispatch: ${taskId} (goldfish)`).length !== 1
      || lines.filter((line) => line === AGY_HOST_OBSERVED_TRAILER).length !== 1) return agyFail("agy-export-commit-trailers");
    const policy = JSON.parse(agyGit(base, ["show", `${parent}:${TRUST_PATH}`]));
    const anchors = policy?.schema === "pipeline.critical-human-proof-policy.v3" ? policy.trustAnchors : null;
    return verifyPortableAgyAuthorshipExport({ exportRecord, taskId, commit, tree, parent,
      changedPaths, trustAnchors: anchors });
  } catch { return agyFail("agy-export-readback-failed"); }
}
