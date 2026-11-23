// SPDX-License-Identifier: SUL-1.0
/**
 * C34-G2 (ADR-0112): read-only Critic carry-forward coverage for a Critic-required dispatch record whose commits after a passed (or
 * PO-residual-accepted) Critic candidate touch only administration and documentation paths. Kept in a read-only leaf (no filesystem-write
 * API) so the Critic dispatch preflight closure stays write-free.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { classifyRegisteredEvidenceOnlyCommits, resolveRetainedCriticCourseRecords } from "./critic-course-admission.mjs";
import { administrationDocumentationOnlyCommit, decideCriticEvidenceCarry, featureBoundDirectoryIds } from "./critic-evidence-carry.mjs";
import { readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, isNoDeliveryOutcome, isTerminalOutcome } from "./dispatch-record.mjs";
import { parseStrictJson } from "./governance-event.mjs";

const PACKET_ID = /^[a-f0-9]{32}$/u;
const COMMIT_OID = /^[a-f0-9]{40}$/u;
const FEATURE_LIMIT = 256;

export function deliveredAuthoredDispatchRecord(record) {
  if (!record || typeof record !== "object") return false;
  if (record.schema === DISPATCH_RECORD_SCHEMA) {
    return (record.outcomeClassification?.kind === "authored-commit" || record.outcomeClassification?.kind === "orchestrator-attested")
      && Array.isArray(record.commits) && record.commits.length === 1 && record.commits[0] === record.candidateCommit;
  }
  return record.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA
    && isTerminalOutcome(record.outcome) && !isNoDeliveryOutcome(record.outcome)
    && Array.isArray(record.commits) && record.commits.length > 0 && record.commits.at(-1) === record.candidateCommit;
}

const coursesAtHeadCache = new Map();

function discoverCoursesAtHead(root, gitRead) {
  const repoRoot = resolve(root);
  let head;
  try { head = gitRead(["rev-parse", "HEAD"]); } catch { return { head: null, byPacket: new Map() }; }
  if (!COMMIT_OID.test(head ?? "")) return { head: null, byPacket: new Map() };
  const cacheKey = `${repoRoot}\0${head}`;
  if (coursesAtHeadCache.has(cacheKey)) return coursesAtHeadCache.get(cacheKey);
  const byPacket = new Map();
  let listing = "";
  try { listing = gitRead(["ls-tree", "--name-only", "-d", head, "specs/"]); } catch { listing = ""; }
  for (const entry of listing.split("\n").filter(Boolean).slice(0, FEATURE_LIMIT)) {
    const featureId = entry.replace(/^specs\//u, "");
    let resolved;
    try { resolved = resolveRetainedCriticCourseRecords({ repoRoot, featureId, candidateCommit: head }); } catch { continue; }
    const history = Array.isArray(resolved?.history) ? resolved.history : [];
    for (let index = 0; index < history.length; index += 1) {
      const packetId = history[index]?.request?.packetId;
      if (typeof packetId === "string") {
        byPacket.set(packetId, { featureId, history, isLast: index === history.length - 1, lastCommit: history.at(-1)?.candidate?.commit ?? null, genesisBase: history[0]?.diff?.base ?? null });
      }
    }
  }
  const result = { head, byPacket };
  if (coursesAtHeadCache.size > 64) coursesAtHeadCache.clear();
  coursesAtHeadCache.set(cacheKey, result);
  return result;
}

function rangeCarriesWithoutContent({ root, reviewedCommit, targetCommit, featureId }) {
  if (typeof featureId === "string" && featureId.length > 0) {
    try {
      const range = classifyRegisteredEvidenceOnlyCommits({
        repoRoot: root, featureId, baseCommit: reviewedCommit, candidateCommit: targetCommit, admitCriticExports: true,
      });
      if (Array.isArray(range?.rangeCommits) && range.rangeCommits.length > 0 && range.correctionCommits.length === 0) return true;
    } catch { /* fall through to pure path-set carry */ }
  }
  const carried = decideCriticEvidenceCarry({
    repoRoot: root, reviewedCommit, candidateCommit: targetCommit,
    featureIds: typeof featureId === "string" && featureId.length > 0 ? featureBoundDirectoryIds(root, targetCommit, featureId) : null,
  });
  return carried?.carried === true;
}

function commitsCarriedFromReview({ root, record, reviewedCommit, genesisBase, featureId, gitIsAncestor, gitIsAtOrBeforeBase }) {
  if (!deliveredAuthoredDispatchRecord(record)) return false;
  const target = record.candidateCommit;
  if (!COMMIT_OID.test(target ?? "") || target === reviewedCommit
    || gitIsAncestor(target, reviewedCommit) || !gitIsAncestor(reviewedCommit, target)) return false;
  const hasFeature = typeof featureId === "string" && featureId.length > 0;
  for (const commit of record.commits) {
    if (!COMMIT_OID.test(commit ?? "")) return false;
    if (genesisBase !== null && COMMIT_OID.test(genesisBase ?? "") && gitIsAncestor(commit, reviewedCommit) && !gitIsAtOrBeforeBase(commit, genesisBase)) continue;
    if (gitIsAncestor(commit, reviewedCommit) || !gitIsAncestor(reviewedCommit, commit)) return false;
    const featureIds = hasFeature ? featureBoundDirectoryIds(root, commit, featureId) : null;
    if (!administrationDocumentationOnlyCommit(root, commit, { featureIds })) return false;
  }
  return rangeCarriesWithoutContent({ root, reviewedCommit, targetCommit: target, featureId });
}

/**
 * Finding (string) or null when an addendum's `candidateCommit` descends from `addendum.reviewCandidateCommit` across only
 * administration/documentation and registered evidence commits. Throws via `gitRead` when `candidateCommit` is not a descendant
 * either (side branch), preserving the caller's existing readback error.
 */
export function postReviewCarryAddendumFinding({ root, addendum, recordBytes, bound, gitRead, gitIsAncestor, gitIsAtOrBeforeBase, readCourseHistory }) {
  gitRead(["merge-base", "--is-ancestor", addendum.reviewCandidateCommit, addendum.candidateCommit]);
  let sourceRecord;
  try { sourceRecord = parseStrictJson(recordBytes); }
  catch { return "Critic addendum does not bind a valid dispatch record"; }
  const discovered = discoverCoursesAtHead(root, gitRead);
  let courseInfo = discovered.byPacket.get(addendum.criticPacketId) ?? null;
  if (courseInfo === null && typeof readCourseHistory === "function") {
    try {
      const history = readCourseHistory({ root, gitRead, criticPacketId: addendum.criticPacketId });
      if (Array.isArray(history) && history.length > 0) {
        const index = history.findIndex((row) => row?.request?.packetId === addendum.criticPacketId);
        if (index >= 0) {
          courseInfo = {
            featureId: history[0]?.courseBinding?.originalFeatureId ?? null,
            history, isLast: index === history.length - 1,
            lastCommit: history.at(-1)?.candidate?.commit ?? null, genesisBase: history[0]?.diff?.base ?? null,
          };
        }
      }
    } catch { courseInfo = null; }
  }
  if (courseInfo !== null && (!courseInfo.isLast || courseInfo.lastCommit !== addendum.reviewCandidateCommit)) {
    return "the addendum must name the last round of the registered Critic course (an earlier round does not carry past a later round)";
  }
  const ok = commitsCarriedFromReview({
    root, record: sourceRecord, reviewedCommit: addendum.reviewCandidateCommit,
    genesisBase: courseInfo?.genesisBase ?? null, featureId: courseInfo?.featureId ?? null,
    gitIsAncestor: (a, b) => gitIsAncestor(gitRead, a, b),
    gitIsAtOrBeforeBase: (a, b) => gitIsAtOrBeforeBase(gitRead, a, b),
  });
  return ok && (bound?.critic?.reviewPass === true || (bound?.residual !== null && bound?.residual !== undefined))
    ? null
    : "consumed Critic receipt is unavailable or invalid (post-review candidate touches paths outside the administration and documentation carry-forward set)";
}

/**
 * Lazy per-scan lookup for `evaluateRepositoryCriticSkipCoverage`: covers a delivered Critic-required record without needing an
 * addendum commit when a passed (or residual-accepted) consumed Critic receipt carries forward across every commit of the record.
 */
export function createPostReviewCarryLookup({ root, gitRead, gitIsAncestor, gitIsAtOrBeforeBase, readBound, loadResidualDeps }) {
  let candidates = null;
  let headCommit = null;
  const init = () => {
    if (candidates !== null) return;
    candidates = [];
    try {
      const gitCommonDir = resolve(root, gitRead(["rev-parse", "--git-common-dir"]));
      const controlRoot = join(gitCommonDir, "agent-pipeline", "critic-packets");
      if (!existsSync(controlRoot)) return;
      const packetIds = readdirSync(controlRoot).filter((name) => PACKET_ID.test(name)).sort();
      if (packetIds.length === 0) return;
      const discovered = discoverCoursesAtHead(root, gitRead);
      headCommit = discovered.head;
      if (headCommit === null) return;
      for (const packetId of packetIds) {
        try {
          const { receipt } = readConsumedCandidateReceipt({ controlRoot, packetId });
          const reviewedCommit = receipt?.candidate?.commit;
          const reviewedTree = receipt?.candidate?.tree;
          if (!COMMIT_OID.test(reviewedCommit ?? "") || !COMMIT_OID.test(reviewedTree ?? "")) continue;
          const courseInfo = discovered.byPacket.get(packetId) ?? null;
          if (courseInfo !== null && (!courseInfo.isLast || courseInfo.lastCommit !== reviewedCommit)) continue;
          const residualDeps = loadResidualDeps({ gitCommonDir, projectDir: root, criticPacketId: packetId }) ?? undefined;
          const bound = readBound({ gitCommonDir, criticPacketId: packetId, candidate: { commit: reviewedCommit, tree: reviewedTree } }, residualDeps);
          if (bound?.critic?.reviewPass !== true && (bound?.residual === null || bound?.residual === undefined)) continue;
          candidates.push({ packetId, reviewedCommit, featureId: courseInfo?.featureId ?? null, genesisBase: courseInfo?.genesisBase ?? null });
        } catch { /* non-consumed or failed/unaccepted packet cannot carry */ }
      }
    } catch { candidates = []; }
  };
  return (record) => {
    if (!deliveredAuthoredDispatchRecord(record)) return null;
    init();
    if (candidates.length === 0 || headCommit === null) return null;
    if (!gitIsAncestor(gitRead, record.candidateCommit, headCommit)) return null;
    for (const entry of candidates) {
      if (commitsCarriedFromReview({
        root, record, reviewedCommit: entry.reviewedCommit, genesisBase: entry.genesisBase, featureId: entry.featureId,
        gitIsAncestor: (a, b) => gitIsAncestor(gitRead, a, b),
        gitIsAtOrBeforeBase: (a, b) => gitIsAtOrBeforeBase(gitRead, a, b),
      })) {
        return { criticPacketId: entry.packetId, reviewCandidateCommit: entry.reviewedCommit };
      }
    }
    return null;
  };
}
