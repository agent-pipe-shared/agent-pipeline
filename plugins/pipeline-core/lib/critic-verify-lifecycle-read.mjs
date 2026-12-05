// SPDX-License-Identifier: SUL-1.0
/**
 * Read-only half of the Critic/Verify lifecycle bridge (C72 W6-DC1): the consumed-course readers that the read-only
 * Critic preflight needs, in a module whose own source holds no filesystem-write API. The declarations were moved
 * byte-for-byte out of critic-verify-lifecycle.mjs, which re-exports every name so each importer keeps its path.
 * Keep this module write-free: its plugin-local import closure is measured by scripts/import-closure-write-scan.mjs.
 */
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { canonicalJson as canonicalCourseJson, sha256Canonical } from "./review-economy.mjs";
import { sessionLaneMatches, validateCriticReviewLineage } from "./critic-review-lineage-core.mjs";
import { isAbsolute, join, resolve } from "node:path";
import { readConsumedSessionAdmission, readConsumedCandidateResult } from "./critic-packet-preflight-read.mjs";
import { validateSessionCriticResult, sessionCriticReceiptForResult } from "./critic-session-result.mjs";
import { validateSessionCriticReceipt } from "./session-critic-finalizer-read.mjs";
import { CVL_OID as OID, PACKET, cvlFail as fail, exact, candidate, bytesSha256 } from "./review-admission-read.mjs";

export const SHA = /^[a-f0-9]{64}$/u;
export const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const CANONICAL_RED_ID = /^[A-Za-z0-9._-]+$/u;
const EVIDENCE_OR_STATE_PATH = /^(?:evidence\/.+|specs\/[^/]+\/evidence\/.+|docs\/state\.md)$/u;

/** GF16-22: single canonical RED evidence artifact path (`evidence/<dispatchId>-red-evidence.txt`). */
export function canonicalRedEvidencePath(dispatchId) {
  return typeof dispatchId === "string" && CANONICAL_RED_ID.test(dispatchId) && dispatchId !== "." && dispatchId !== ".."
    ? `evidence/${dispatchId}-red-evidence.txt`
    : null;
}

/** GF16-22: true only for evidence or state paths whose commits do not change the product tree. */
export function isEvidenceOrStateOnlyPath(path) {
  return coursePath(path) && EVIDENCE_OR_STATE_PATH.test(path);
}

/** Pure projection; only readConsumedCriticCourseResult supplies journal authority. */
export function projectConsumedCriticFindings({ packetId, findings }) {
  if (!PACKET.test(packetId ?? "") || !Array.isArray(findings)) fail("CVL-COURSE-FINDINGS", "Invalid consumed finding projection.");
  const severity = { blocker: "critical", major: "high", minor: "medium" };
  return findings.map((finding, index) => {
    if (!exact(finding, ["gap", "risk", "severity", "evidence", "spec_ref"])
      || !Object.hasOwn(severity, finding.severity)
      || ["gap", "risk", "evidence", "spec_ref"].some(key => typeof finding[key] !== "string")) {
      fail("CVL-COURSE-FINDINGS", "Invalid raw consumed finding.");
    }
    return Object.freeze({ id: `CRF-${packetId}-${index + 1}`, priorFindingId: null,
      severity: severity[finding.severity], status: "open", evidenceSha256: sha256Canonical(finding) });
  });
}

// `spawn` is a test seam (default: the real spawnSync) so a stub can capture the git child environment.
export function courseGitBytes(root, args, spawn = spawnSync) {
  const result = spawn("git", ["-C", root, ...args], { shell: false, encoding: null,
    timeout: 10000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? "", LANG: "C", LC_ALL: "C",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: GIT_NULL_DEVICE,
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_CONFIG_COUNT: "0", GIT_TERMINAL_PROMPT: "0" } });
  if (!isSuccessfulSpawn(result) || result.signal !== null) fail("CVL-COURSE-REGISTRATION-UNAVAILABLE", "Registered course observation unavailable.");
  return result.stdout;
}
function coursePath(path) {
  return typeof path === "string" && path.length <= 256 && !isAbsolute(path)
    && !path.includes("\\") && !path.includes("\0") && path.split("/").every(part => part !== "" && part !== "." && part !== "..");
}
function courseRecordAt(repository, expected) {
  if (!exact(expected, ["path", "sha256", "recordSha256", "reviewId", "courseKey"])
    || !coursePath(expected.path) || !SHA.test(expected.sha256 ?? "") || !SHA.test(expected.recordSha256 ?? "")
    || typeof expected.reviewId !== "string" || !(expected.courseKey === null || SHA.test(expected.courseKey ?? ""))) {
    fail("CVL-COURSE-RECORD", "Expected retained record locator is invalid.");
  }
  const match = /^specs\/([^/]+)\/evidence\//u.exec(expected.path);
  if (!match || !FEATURE_ID.test(match[1])) fail("CVL-COURSE-RECORD", "Retained record path is invalid.");
  const root = repository.repoRoot, commit = repository.registrationCommit;
  const manifest = JSON.parse(courseGitBytes(root, ["show", `${commit}:specs/${match[1]}/lifecycle.json`]));
  const registrations = manifest?.artifacts?.filter(row => row.path === expected.path) ?? [];
  if (manifest.schema !== "pipeline.feature-package.v1" || manifest.feature?.id !== match[1] || registrations.length !== 1) {
    fail("CVL-COURSE-REGISTRATION", "Retained record is not uniquely registered.");
  }
  const registration = registrations[0];
  if (registration.class !== "candidate-evidence" || registration.authority !== false || registration.mutability !== "immutable"
    || registration.retention !== "retain" || registration.sha256 !== expected.sha256) fail("CVL-COURSE-REGISTRATION", "Retained registration is invalid.");
  const treeRow = courseGitBytes(root, ["ls-tree", "-z", commit, "--", expected.path]).toString("utf8");
  if (!/^100644 blob (?:[a-f0-9]{40}|[a-f0-9]{64})\t[^\0]+\0$/u.test(treeRow)
    || !treeRow.endsWith(`\t${expected.path}\0`)) fail("CVL-COURSE-REGISTRATION", "Retained record must be a regular nonexecuting Git blob.");
  const bytes = courseGitBytes(root, ["show", `${commit}:${expected.path}`]);
  if (bytesSha256(bytes) !== expected.sha256) fail("CVL-COURSE-RECORD", "Retained record digest differs.");
  const retained = JSON.parse(bytes);
  if (!validateCriticReviewLineage(retained).ok || retained.reviewId !== expected.reviewId
    || retained.recordSha256 !== expected.recordSha256 || (retained.courseBinding?.courseKey ?? null) !== expected.courseKey) {
    fail("CVL-COURSE-RECORD", "Retained course record binding differs.");
  }
  return retained;
}

/** Re-read the actual consumed journal and the exact registered terminal record. */
export function readConsumedCriticCourseResult(input) {
  try {
    if (!exact(input, ["resolvedRepository", "packetId", "expectedCandidate", "expectedRange", "expectedRecord"])
      || !PACKET.test(input.packetId ?? "") || !candidate(input.expectedCandidate)
      || !exact(input.expectedRange, ["base", "commit", "diffSha256"])
      || !OID.test(input.expectedRange.base ?? "") || !OID.test(input.expectedRange.commit ?? "")
      || !SHA.test(input.expectedRange.diffSha256 ?? "")) fail("CVL-COURSE-INPUT", "Consumed course input is invalid.");
    const repository = input.resolvedRepository;
    if (!exact(repository, ["repoRoot", "gitCommonDir", "controlRoot", "registrationCommit"])
      || !isAbsolute(repository.repoRoot) || !isAbsolute(repository.gitCommonDir) || !OID.test(repository.registrationCommit ?? "")) {
      fail("CVL-COURSE-INPUT", "Resolved repository is invalid.");
    }
    const root = realpathSync(repository.repoRoot);
    const common = realpathSync(resolve(root, courseGitBytes(root, ["rev-parse", "--git-common-dir"]).toString("utf8").trim()));
    if (root !== repository.repoRoot || common !== repository.gitCommonDir
      || repository.controlRoot !== join(common, "agent-pipeline", "critic-packets")) fail("CVL-COURSE-INPUT", "Resolved journal boundary differs.");
    let consumed;
    try { consumed = readConsumedCandidateResult({ controlRoot: repository.controlRoot, packetId: input.packetId }); }
    catch (error) {
      if (error?.code === "ENOENT" || error?.code === "CPP-ABSENT" || /UNAVAILABLE|NOT-FOUND|READ/u.test(error?.code ?? "")) {
        return Object.freeze({ ok: false, status: "unavailable", code: "CVL-COURSE-JOURNAL-UNAVAILABLE" });
      }
      fail("CVL-COURSE-JOURNAL", "Consumed journal is contradictory or unavailable.");
    }
    const { packet, receipt, result } = consumed;
    validateSessionCriticResult(result, packet);
    validateSessionCriticReceipt(receipt);
    if (canonicalCourseJson(sessionCriticReceiptForResult(result)) !== canonicalCourseJson(receipt)
      || packet.packetId !== input.packetId || packet.candidate.commit !== input.expectedCandidate.commit
      || packet.candidate.tree !== input.expectedCandidate.tree
      || canonicalCourseJson(result.reviewRange) !== canonicalCourseJson(input.expectedRange)) fail("CVL-COURSE-BINDING", "Consumed packet/result/receipt binding differs.");
    const receiptSha256 = sha256Canonical(receipt), resultSha256 = sha256Canonical(result);
    // C33A: a round-scope PO exception result has no verdict (no Critic ran) and retains no course record; the fragment travels with the value and is never a Critic pass.
    const findings = projectConsumedCriticFindings({ packetId: input.packetId, findings: result.verdict?.findings ?? [] });
    let recordSha256 = null;
    if (input.expectedRecord !== null) {
      if (result.verdict === undefined) fail("CVL-COURSE-RECORD", "A PO exception round has no verdict and retains no course record.");
      const retained = courseRecordAt(repository, input.expectedRecord);
      if (retained.request.packetId !== input.packetId || retained.candidate.commit !== packet.candidate.commit
        || retained.candidate.tree !== packet.candidate.tree || retained.diff.base !== packet.diff.base
        || retained.diff.sha256 !== packet.diff.sha256
        || retained.verdict.resultSha256 !== resultSha256 || !retained.verdict.schemaValid
        // D207: a PASS that still reports findings is recorded as "findings" (critic-review-lineage.mjs).
        || retained.verdict.status !== (result.verdict.pass && (result.verdict.findings?.length ?? 0) === 0 ? "no-findings" : "findings")
        || retained.references.packetSha256 !== sha256Canonical(packet)
        || retained.references.requestSha256 !== packet.bindings.requestSha256
        || retained.coverage.complete !== true || retained.coverage.receiptSha256 !== receiptSha256
        // N20/D206: the lane is that of this round's own Critic run (derived from the hosting session and the packet); a lane
        // registered before the fix (the hosting session itself) stays valid. Same helper as the lineage compiler.
        || !sessionLaneMatches(retained.lane, { session: result.session, packetId: input.packetId, packetDigest: receipt.packetDigest })) {
        fail("CVL-COURSE-RECORD", "Retained record is not bound to the genuine consumed result.");
      }
      if (retained.schema === "pipeline.critic-review-lineage.v2") {
        const claim = readConsumedCourseClaimBinding({ resolvedRepository: repository, packetId: input.packetId, expectedCandidate: input.expectedCandidate });
        if (!claim.ok) return claim;
        if (retained.courseBinding.courseSourceSha256 !== claim.value.courseSourceSha256
          || retained.courseBinding.courseDecisionSha256 !== claim.value.courseDecisionSha256) fail("CVL-COURSE-RECORD", "Retained course digests differ from actual consumed admission.");
        const bindings = result.verdict.findings.map((finding,index) => ({ findingId: findings[index].id, index, sha256: sha256Canonical(finding) }));
        const expected = { packetId: input.packetId, packetDigest: receipt.packetDigest, receiptSha256,
          resultSha256, verdictSha256: receipt.verdictSha256, findingBindings: bindings };
        if (canonicalCourseJson(retained.consumedResult) !== canonicalCourseJson(expected)) fail("CVL-COURSE-RECORD", "Retained consumed-result bindings differ.");
      }
      for (const finding of findings) {
        const rows = retained.findings.filter(row => row.evidenceSha256 === finding.evidenceSha256 && row.severity === finding.severity && row.status === "open"
          && (retained.schema !== "pipeline.critic-review-lineage.v2" || row.id === finding.id));
        if (rows.length !== 1 || (retained.schema === "pipeline.critic-review-lineage.v2" && rows[0].id !== finding.id)) fail("CVL-COURSE-FINDINGS", "Retained raw finding binding differs.");
      }
      recordSha256 = retained.recordSha256;
    }
    return Object.freeze({ ok: true, value: Object.freeze({ packet, receipt, result,
      receiptSha256, resultSha256, recordSha256, findings, ...(result.poException === undefined ? {} : { poException: result.poException }) }) });
  } catch (error) {
    return Object.freeze({ ok: false, status: /UNAVAILABLE/u.test(error?.code ?? "") ? "unavailable" : "refused",
      code: typeof error?.code === "string" && /^(?:CVL|SCF)-/u.test(error.code) ? error.code : "CVL-COURSE-INVALID" });
  }
}

/** Observe the real consumed admission; serialized caller course claims are not inputs. */
export function readConsumedCourseClaimBinding(input) {
  try {
    if (!exact(input, ["resolvedRepository", "packetId", "expectedCandidate"])) fail("CVL-COURSE-INPUT", "Claim-binding input is invalid.");
    const repository = input.resolvedRepository;
    if (!exact(repository, ["repoRoot", "gitCommonDir", "controlRoot", "registrationCommit"])
      || !isAbsolute(repository.repoRoot) || !isAbsolute(repository.gitCommonDir)
      || !OID.test(repository.registrationCommit ?? "") || !PACKET.test(input.packetId ?? "")
      || !candidate(input.expectedCandidate)) fail("CVL-COURSE-INPUT", "Claim-binding repository is invalid.");
    const root = realpathSync(repository.repoRoot);
    const common = realpathSync(resolve(root, courseGitBytes(root, ["rev-parse", "--git-common-dir"]).toString("utf8").trim()));
    if (root !== repository.repoRoot || common !== repository.gitCommonDir
      || repository.controlRoot !== join(common, "agent-pipeline", "critic-packets")) fail("CVL-COURSE-INPUT", "Claim journal boundary differs.");
    const actual = readConsumedSessionAdmission({ controlRoot: repository.controlRoot, packetId: input.packetId });
    validateSessionCriticResult(actual.result, actual.packet);
    validateSessionCriticReceipt(actual.receipt);
    if (canonicalCourseJson(sessionCriticReceiptForResult(actual.result)) !== canonicalCourseJson(actual.receipt)
      || actual.packet.candidate.commit !== input.expectedCandidate.commit
      || actual.packet.candidate.tree !== input.expectedCandidate.tree) fail("CVL-COURSE-BINDING", "Consumed claim candidate/result differs.");
    return Object.freeze({ ok: true, value: Object.freeze({
      courseSourceSha256: actual.admission.courseSourceSha256,
      courseDecisionSha256: actual.admission.courseDecisionSha256,
      preflightSha256: actual.admission.preflightSha256,
      admissionSha256: sha256Canonical(actual.admission) }) });
  } catch (error) {
    return Object.freeze({ ok: false, status: error?.code === "ENOENT" || error?.code === "CPP-ABSENT"
      || /UNAVAILABLE/u.test(error?.code ?? "") ? "unavailable" : "refused",
      code: /^(?:CVL|CPP|SCF)-/u.test(error?.code ?? "") ? error.code : "CVL-COURSE-INVALID" });
  }
}

/**
 * GF16-22: check whether HEAD drifted past a frozen product candidate commit.
 * Commits in `candidateCommit..headCommit` whose diff touches ONLY `evidence/**`,
 * `specs/<feature>/evidence/**`, or `docs/state.md` (regular non-executable files)
 * leave the product tree identical and are not counted as candidate drift.
 */
export function candidateProductDrifted({ repoRoot, candidateCommit, headCommit = "HEAD" } = {}, spawn = spawnSync) {
  const result = (drifted, extra = {}) => Object.freeze({
    drifted, evidenceOnly: false, candidateCommit: candidateCommit ?? null, headCommit: headCommit ?? null,
    passedOverCommits: Object.freeze([]), changedPaths: Object.freeze([]), offendingPaths: Object.freeze([]), ...extra,
  });
  try {
    if (typeof repoRoot !== "string" || repoRoot === "" || !OID.test(candidateCommit ?? "")
      || typeof headCommit !== "string" || headCommit === "") return result(true, { reason: "invalid-input" });
    const root = realpathSync(repoRoot);
    const headOid = courseGitBytes(root, ["rev-parse", "--verify", `${headCommit}^{commit}`], spawn).toString("utf8").trim();
    if (!OID.test(headOid)) return result(true, { reason: "unreadable-head" });
    if (candidateCommit === headOid) return result(false, { headCommit: headOid });
    try { courseGitBytes(root, ["merge-base", "--is-ancestor", candidateCommit, headOid], spawn); }
    catch { return result(true, { reason: "not-ancestor", headCommit: headOid }); }
    const commits = courseGitBytes(root, ["rev-list", "--reverse", `${candidateCommit}..${headOid}`], spawn)
      .toString("utf8").split("\n").map((line) => line.trim()).filter(Boolean);
    if (commits.length === 0 || commits.length > 512 || commits.some((oid) => !OID.test(oid))) {
      return result(true, { reason: "unreadable-range", headCommit: headOid });
    }
    const allChanged = new Set();
    const offending = new Set();
    for (const commit of commits) {
      const parents = courseGitBytes(root, ["rev-list", "--parents", "-n", "1", commit], spawn)
        .toString("utf8").trim().split(/\s+/u);
      if (parents.length !== 2 || parents[0] !== commit) {
        return result(true, { reason: "merge-or-root-commit", headCommit: headOid });
      }
      const raw = courseGitBytes(root, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", parents[1], commit, "--"], spawn).toString("utf8");
      const fields = raw.split("\0").filter(Boolean);
      if (fields.length === 0 || fields.length % 2 !== 0) {
        return result(true, { reason: "empty-or-unreadable-diff", headCommit: headOid });
      }
      for (let index = 0; index < fields.length; index += 2) {
        const meta = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AMD])$/u.exec(fields[index]);
        const path = fields[index + 1];
        if (!meta) return result(true, { reason: "unreadable-diff-entry", headCommit: headOid });
        allChanged.add(path);
        const regularModes = (meta[1] === "000000" || meta[1] === "100644") && (meta[2] === "000000" || meta[2] === "100644");
        if (!regularModes || !isEvidenceOrStateOnlyPath(path)) offending.add(path);
      }
    }
    if (offending.size > 0) {
      return result(true, { reason: "product-changed", headCommit: headOid, changedPaths: Object.freeze([...allChanged]), offendingPaths: Object.freeze([...offending]) });
    }
    return result(false, { evidenceOnly: true, headCommit: headOid, passedOverCommits: Object.freeze(commits), changedPaths: Object.freeze([...allChanged]) });
  } catch {
    return result(true, { reason: "unreadable" });
  }
}
