// SPDX-License-Identifier: SUL-1.0
// Guard module "review-admission-read-support-1" (layer 0), split out of review-admission-read.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { sha256Canonical } from "./review-economy.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve, isAbsolute, join, parse, posix, sep, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { loadResidualAcceptanceDepsForPacket } from "./critic-verify-readiness-read.mjs";
import { residualReasonClassRefusal } from "./critical-action-authorization-read.mjs";
import { resolveRetainedCriticCourseRecords } from "./critic-course-admission.mjs";
import { DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, LEGACY_DISPATCH_RECORD_SCHEMA, isNoDeliveryOutcome, isTerminalOutcome, validateDispatchRecord, validatePreviousDispatchRecord, validateLegacyDispatchRecord } from "./dispatch-record.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { canonical, verifyPoApprovalProof, createPoApprovalIntent } from "./po-approval-proof.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy-read.mjs";
import { derivePoGateRepositoryFingerprint, validatePoGateAuthorityForRepository } from "./po-gate-authority-read.mjs";
import { resolveAuthorityArtifactPath } from "./project-authority-read.mjs";
import { resolvePoKeyDirectory } from "./po-human-approval-read.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { canonicalJson, sha256, packetDigestMatches, readConsumedCandidateResult, readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { validateSessionCriticReceipt } from "./session-critic-finalizer-read.mjs";
import { readCriticPoExceptionEnvelopes, requireCriticPoException } from "./critic-po-exception.mjs";
import { postReviewCarryAddendumFinding } from "./critic-dispatch-carry-read.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_ROOT = resolve(HERE, "..", "..", "..");

export const EVIDENCE_DIR = "evidence";

export const DISPATCH_RECORD_PATTERN = /^dispatch-record-.+\.json$/u;

export const CRITIC_ADDENDUM_PATTERN = /^dispatch-critic-addendum-.+\.json$/u;

export const LEGACY_RECONCILE_SCHEMA = "pipeline.legacy-dispatch-reconcile-index.v1";

export const DEFAULT_LEGACY_RECONCILE_INDEX_PATH = "evidence/legacy-dispatch-reconcile-index.json";

export const ABANDONED_V3_RECOVERY_INDEX_SCHEMA = "pipeline.abandoned-v3-dispatch-recovery-index.v1";

export const DEFAULT_ABANDONED_V3_RECOVERY_INDEX_PATH = "evidence/abandoned-v3-dispatch-recovery-index.json";

export const ABANDONED_V3_TASKS = ["ALF-ADOPTION-PROOF", "ALF-RECOVERY-PLAN"];

export const ABANDONED_V3_OBSERVATION_SCHEMA = "pipeline.abandoned-v3-dispatch-recovery-observation.v1";

export const SHA256 = /^[a-f0-9]{64}$/u;

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export function exactObject(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const actual = Object.keys(value);
  const unknown = actual.filter((key) => !keys.includes(key));
  const missing = keys.filter((key) => !Object.hasOwn(value, key));
  if (unknown.length || missing.length) throw new Error(`${label} is not closed (unknown=${unknown.join(",") || "none"}; missing=${missing.join(",") || "none"})`);
}

export function digestMatches(bytes, expected, label) {
  if (typeof expected !== "string" || !SHA256.test(expected)) return `${label}: sha256 must be a lowercase SHA-256 digest`;
  const actual = createHash("sha256").update(bytes).digest("hex");
  return actual === expected ? null : `${label}: SHA-256 digest mismatch`;
}

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function readGit(root, args, options = {}) {
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  return (options.gitRead ?? ((gitArgs) => execFileSync("git", gitArgs, {
    cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024, env: gitEnv,
  }).trim()))(args);
}

export function abandonedV3RecordFinding(entry, retirement) {
  if (!retirement) return null;
  if (entry.path !== retirement.recordPath || entry.sha256 !== retirement.recordSha256
    || entry.record?.schema !== PREVIOUS_DISPATCH_RECORD_SCHEMA
    || entry.record?.outcome !== "in-progress" || entry.record?.candidateCommit !== retirement.candidateCommit
    || !Array.isArray(entry.record?.commits) || entry.record.commits.length !== 0
    || entry.record?.taskId !== retirement.taskId) return `${entry.path}: recovery index no longer matches this exact in-progress v3 record`;
  return null;
}

export function terminalAuthoredDelivery(record) {
  const delivered = isTerminalOutcome(record?.outcome) && !isNoDeliveryOutcome(record?.outcome)
    && Array.isArray(record?.commits) && record.commits.length > 0
    && record.commits.at(-1) === record.candidateCommit;
  if (record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA) return delivered;
  return record?.schema === DISPATCH_RECORD_SCHEMA && delivered
    && (record?.outcomeClassification?.kind === "authored-commit"
      || record?.outcomeClassification?.kind === "orchestrator-attested");
}

export function admittedKindOf(record) {
  return record?.schema === DISPATCH_RECORD_SCHEMA ? record.outcomeClassification.kind : null;
}

export function verifyCandidateDescendsFromRecord(root, recordCandidate, reviewCandidate, options = {}) {
  const gitRead = options.gitRead ?? ((args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key))),
  }).trim());
  try { gitRead(["merge-base", "--is-ancestor", recordCandidate, reviewCandidate]); return { ok: true }; }
  catch (error) {
    if (error?.status === 1) return { ok: false, notDescendant: true };
    return { ok: false, finding: `candidate ancestry could not be verified (${error.code ?? error.status ?? "git-readback"})` };
  }
}

export function reconciledNoCommitFinding(record, entry) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return "reconciled historical record must be an object";
  if (!Array.isArray(record.commits) || record.commits.length !== 0) return "reconciled historical record must declare exactly zero commits";
  if (!isTerminalOutcome(record.outcome)) return "reconciled historical record must declare a terminal outcome";
  if (entry.terminalKind === "read-only" && !["completed", "completed-analysis-only", "analysis-complete", "partial-analysis-only"].includes(record.outcome) && !/(?:read-only|analysis-only)/u.test(record.outcome)) return "read-only reconciliation requires a completed, read-only, or analysis-only historical outcome";
  return null;
}

const COMMIT_OID = /^[a-f0-9]{40}$/u;

/** True when `ancestor` is an ancestor of, or equal to, `descendant`; false only on git's "not an ancestor" exit (1). Anything else throws. */
export function gitIsAncestor(gitRead, ancestor, descendant) {
  try { gitRead(["merge-base", "--is-ancestor", ancestor, descendant]); return true; }
  catch (error) { if (error?.status === 1) return false; throw error; }
}

/**
 * The base of a ROOT-candidate review (a greenfield consumer's round 1, the preflight's `base.commit` null) is the EMPTY TREE, not a
 * commit: no commit lies at or before it, and `merge-base --is-ancestor` refuses a tree object. The whole-chain walk found the close
 * ending in CLOSE-CRITIC-EVIDENCE-MISSING for such a course.
 */
const EMPTY_TREE_OID = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

export function gitIsAtOrBeforeBase(gitRead, commit, base) {
  return base === EMPTY_TREE_OID ? false : gitIsAncestor(gitRead, commit, base);
}

/**
 * D212 (N33 B): a consumed, passed Critic receipt whose packet carries ANOTHER task id (a feature-wide Critic course) satisfies a
 * required record when the record's commit lies inside the receipt's reviewed range.
 *
 * The reviewed range is read from the validated receipt, `bound.critic.reviewRange = { base, commit, diffSha256 }`.
 * `readBoundConsumedCriticReceipt` has already proved that it equals the consumed packet's `diff` and that its `commit` is the
 * review candidate; a receipt always names a `base` (the receipt validator requires one). The range is the half-open set
 * (base, commit]: the record's commit must be an ancestor of, or equal to, the review candidate and must NOT be an ancestor of, or
 * equal to, the base. A course packet never lists the record as reviewed evidence, so the record-binding checks of the task-bound
 * route do not apply; the private snapshot, when present, keeps its exact key shape and its assurance (null or orchestrator-attested).
 */
/** D217 (N35 A, C): shared text of a failed receipt that no valid PO residual acceptance binds; names the accept route. */
const FAILED_RECEIPT_FINDING = "Critic addendum does not match a passed, consumed, task-bound Critic receipt: a failed receipt never binds without a PO residual acceptance of its minor findings (the PO's own attended step: node <plugin-root>/scripts/pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet <packet-id>)";

const COURSE_LINEAGE_FEATURE_LIMIT = 256;

const courseHistoryCache = new Map();

/**
 * D217 (N35 B): the registered Critic course the addendum's packet belongs to, or null. The course is derived from the packet id
 * alone (no field is added to the addendum): every registered lineage record carries `request.packetId`, and the records of one
 * course live in one feature package's `specs/<featureId>/lifecycle.json`. The feature id therefore falls out of the path that holds
 * the record, whichever feature the close is for. The manifest is read at the repository HEAD, not at the review candidate: the
 * lineage record of the LAST round is registered in a commit after that round's candidate.
 */
function defaultReadCourseHistory({ root, gitRead, criticPacketId }) {
  const head = gitRead(["rev-parse", "HEAD"]);
  const repoRoot = resolve(root);
  const key = `${repoRoot}\0${head}\0${criticPacketId}`;
  if (courseHistoryCache.has(key)) return courseHistoryCache.get(key);
  let found = null;
  const unreadable = [];
  const listing = gitRead(["ls-tree", "--name-only", "-d", head, "specs/"]);
  for (const entry of listing.split("\n").filter(Boolean).slice(0, COURSE_LINEAGE_FEATURE_LIMIT)) {
    const featureId = entry.replace(/^specs\//u, "");
    let resolved;
    // The reader of the CURRENT registration route (lineage rows of schema v1 and v2), not the v1-only runtime reader. A feature without
    // a course legitimately throws, so the failure never stops the walk; its code is remembered (a directory without a manifest is no
    // package and stays silent) so that "no course found" can name why a feature's history could not be read (C68 S7).
    try { resolved = resolveRetainedCriticCourseRecords({ repoRoot, featureId, candidateCommit: head }); } catch (error) {
      if (typeof error?.code === "string" && error.code !== "CCA-MANIFEST-READ" && unreadable.length < 3) unreadable.push(`the course history of feature ${featureId} could not be read: ${error.code}`);
      continue;
    }
    if (Array.isArray(resolved?.history) && resolved.history.some((row) => row?.request?.packetId === criticPacketId)) { found = resolved.history; break; }
  }
  // No course found: null, or the reasons the walk could not read a history (`courseChainFinding` names them in its refusal text).
  const result = found ?? (unreadable.length > 0 ? Object.freeze({ unreadable: Object.freeze(unreadable) }) : null);
  if (courseHistoryCache.size > 64) courseHistoryCache.clear();
  courseHistoryCache.set(key, result);
  return result;
}

/**
 * D217 (N35 B): a record is covered by the UNION of the reviewed ranges of the registered rounds of one course when (1) the addendum
 * names the LAST round of that course (its packet and its review candidate), (2) that round passed or is residual-accepted (checked by
 * the caller through the bound receipt), (3) the rounds form one connected chain (a delta round starts at the previous round's
 * candidate; a full round starts at the course genesis base) and (4) the record's commit is an ancestor of, or equal to, the last
 * candidate and not an ancestor of, or equal to, the genesis base. Earlier rounds may carry findings: the later rounds reviewed the
 * corrections. Returns null when covered, else the reason.
 */
function courseChainFinding(addendum, bound, history, gitRead) {
  const unreadable = !Array.isArray(history) && Array.isArray(history?.unreadable) ? history.unreadable : [];
  const notRound = `the Critic packet is no round of a registered Critic course${unreadable.length > 0 ? ` (${unreadable.join("; ")})` : ""}`;
  if (!Array.isArray(history) || history.length === 0) return notRound;
  const index = history.findIndex((row) => row?.request?.packetId === addendum.criticPacketId);
  if (index < 0) return notRound;
  const last = history.at(-1);
  if (index !== history.length - 1 || last?.candidate?.commit !== addendum.reviewCandidateCommit) {
    return "the addendum must name the last round of the registered Critic course (an earlier round does not cover the records of the later rounds)";
  }
  if (bound.critic?.reviewRange?.base !== last?.diff?.base) return "the registered last round and the consumed receipt name different reviewed ranges";
  const genesisBase = history[0]?.diff?.base;
  if (!COMMIT_OID.test(genesisBase ?? "")) return "the registered rounds do not form one connected chain (the course genesis base is not a commit)";
  for (let round = 0; round < history.length; round += 1) {
    const base = history[round]?.diff?.base;
    const head = history[round]?.candidate?.commit;
    const mode = history[round]?.request?.mode;
    const connected = COMMIT_OID.test(base ?? "") && COMMIT_OID.test(head ?? "")
      && (round === 0 || (mode === "delta" && base === history[round - 1].candidate.commit) || (mode === "full" && base === genesisBase));
    if (!connected || !(base === EMPTY_TREE_OID || gitIsAncestor(gitRead, base, head))) return `the registered rounds do not form one connected chain (round ${round + 1} breaks it)`;
  }
  if (!gitIsAncestor(gitRead, addendum.candidateCommit, last.candidate.commit)) return "the commit is not an ancestor of the last candidate of the registered course";
  if (gitIsAtOrBeforeBase(gitRead, addendum.candidateCommit, genesisBase)) return "the commit is not after the course genesis base";
  return null;
}

/**
 * C72 W4-K4 (B22): the close derivation writes an addendum only when EXACTLY ONE consumed receipt binds the record. A slice dispatch of a passed split round is bound twice by the unchanged
 * binding rule: by the split round's own reviewed range, and, through the registered course chain, by the last round of the same course (the correction's delta round). That reading made
 * every such record "ambiguous" and left the addendum to be written by hand. `ownRange(cover)` asks the same rule with the course lookup switched off (`readCourseHistory: () => null`), so it
 * holds only for a receipt whose own reviewed range contains the commit. One own-range cover decides among several valid covers; two own-range covers, or none, stay ambiguous (null),
 * and a single cover is used as before. This only chooses among receipts the binding rule already accepts; the writer verifies the chosen binding again.
 */
export function preferOwnRangeCover(covers, ownRange, options = {}) {
  if (!Array.isArray(covers) || covers.length === 0) return null;
  if (covers.length === 1) return covers[0];
  const own = covers.filter((cover) => { try { return ownRange(cover) === true; } catch { return false; } });
  if (own.length === 1) return own[0];
  if (typeof options?.preferredPacketId === "string" && options.preferredPacketId !== "") {
    return covers.find((cover) => cover?.packetId === options.preferredPacketId) ?? null;
  }
  return null;
}

function courseReceiptFinding(addendum, bound, gitRead, { root, readCourseHistory } = {}) {
  const single = singleReceiptFinding(addendum, bound, gitRead);
  if (single === null) return null;
  // Not inside this one receipt's range: the registered course, when there is one, may still cover the record (D217 B).
  let chain;
  try {
    const history = (readCourseHistory ?? defaultReadCourseHistory)({ root, gitRead, criticPacketId: addendum.criticPacketId });
    chain = courseChainFinding(addendum, bound, history, gitRead);
  } catch { return single; }
  return chain === null ? null : `${single}; nor does the registered Critic course cover it (${chain})`;
}

function singleReceiptFinding(addendum, bound, gitRead) {
  const prefix = "Critic addendum does not match a passed, consumed Critic receipt of this task or a course receipt whose reviewed range contains the record's commit";
  const range = bound.critic.reviewRange;
  if (range === null || typeof range !== "object" || !COMMIT_OID.test(range.base ?? "") || range.commit !== addendum.reviewCandidateCommit) {
    return `${prefix} (the receipt names no reviewed range ending at the review candidate)`;
  }
  const local = bound.packet?.coordinatorOnly?.localDispatchEvidence;
  if (local !== undefined) {
    const legacyForm = !Object.hasOwn(local ?? {}, "assurance");
    try {
      exactObject(local, legacyForm
        ? ["schema", "taskId", "recordPath", "recordSha256", "sourceCandidateCommit", "reviewCandidateCommit", "snapshotId"]
        : ["schema", "taskId", "recordPath", "recordSha256", "sourceCandidateCommit", "reviewCandidateCommit", "assurance", "snapshotId"], "private local dispatch evidence");
    } catch { return "Critic packet private local dispatch snapshot does not bind the exact immutable dispatch record"; }
    if (!legacyForm && local.assurance !== null && local.assurance !== "orchestrator-attested") {
      return "Critic packet private local dispatch snapshot does not bind the exact immutable dispatch record";
    }
  }
  if (!gitIsAncestor(gitRead, addendum.candidateCommit, range.commit)) return `${prefix} (the commit is not an ancestor of the reviewed candidate)`;
  if (gitIsAtOrBeforeBase(gitRead, addendum.candidateCommit, range.base)) return `${prefix} (the commit is not after the reviewed range base)`;
  return null;
}

export function boundCriticReviewFinding(root, addendum, recordBytes, options = {}) {
  try {
    const readBound = options.readBoundCriticReceipt ?? ((input, deps) => readBoundConsumedCriticReceipt(input, deps));
    const loadResidualDeps = options.loadResidualDeps ?? ((input) => loadResidualAcceptanceDepsForPacket(input));
    const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
    const gitRead = options.gitRead ?? ((args) => execFileSync("git", args, {
      cwd: root, encoding: "utf8", maxBuffer: 1024 * 1024,
      env: gitEnv,
    }).trim());
    const readGitBlob = options.readGitBlob ?? ((oid) => execFileSync("git", ["cat-file", "blob", oid], {
      cwd: root, maxBuffer: 1024 * 1024, env: gitEnv,
    }));
    const gitCommonDir = resolve(root, gitRead(["rev-parse", "--git-common-dir"]));
    const ancestorOfReviewed = gitIsAncestor(gitRead, addendum.candidateCommit, addendum.reviewCandidateCommit);
    const tree = gitRead(["rev-parse", "--verify", `${addendum.reviewCandidateCommit}^{tree}`]);
    // D217 (N35 A): the PO residual acceptance of this packet's receipt (the same loader Verify and the push gate use) reaches the
    // receipt reader, which admits a failed receipt only through a candidate-, digest- and finding-set-bound, all-minor acceptance.
    const residualDeps = loadResidualDeps({ gitCommonDir, projectDir: root, criticPacketId: addendum.criticPacketId }) ?? undefined;
    let bound;
    try {
      bound = readBound({ gitCommonDir, criticPacketId: addendum.criticPacketId,
        candidate: { commit: addendum.reviewCandidateCommit, tree } }, residualDeps);
    } catch (error) {
      if (error?.code === "CVL-CRITIC-FAILED") return FAILED_RECEIPT_FINDING;
      throw error;
    }
    if (bound?.critic?.candidate?.commit !== addendum.reviewCandidateCommit
      || bound.criticReceiptSha256 !== addendum.criticReceiptSha256) {
      return "Critic addendum does not match a passed, consumed, task-bound Critic receipt";
    }
    // A failed receipt never binds without a valid PO residual acceptance (`residual` is non-null only then).
    if (bound.critic.reviewPass !== true && (bound.residual === null || bound.residual === undefined)) return FAILED_RECEIPT_FINDING;
    if (!ancestorOfReviewed) {
      return postReviewCarryAddendumFinding({ root, addendum, recordBytes, bound, gitRead, gitIsAncestor, gitIsAtOrBeforeBase, readCourseHistory: options.readCourseHistory ?? defaultReadCourseHistory });
    }
    if (bound?.packet?.request?.taskId !== addendum.taskId) {
      // D212 (N33 B): task-id equality stays sufficient (below); a receipt of another task id is a course receipt and satisfies the
      // record when the record's commit lies inside the receipt's reviewed range or, D217 (N35 B), inside the union of the
      // reviewed ranges of the registered rounds of the same course (this receipt being its last round).
      return courseReceiptFinding(addendum, bound, gitRead, { root, readCourseHistory: options.readCourseHistory });
    }
    const localDispatchEvidence = bound.packet.coordinatorOnly?.localDispatchEvidence;
    if (localDispatchEvidence !== undefined) {
      // A packet claimed before the assurance field carries the exact old key set and the old digest; it reads as assurance null.
      const legacyForm = !Object.hasOwn(localDispatchEvidence ?? {}, "assurance");
      try {
        exactObject(localDispatchEvidence, legacyForm
          ? ["schema", "taskId", "recordPath", "recordSha256", "sourceCandidateCommit", "reviewCandidateCommit", "snapshotId"]
          : ["schema", "taskId", "recordPath", "recordSha256",
            "sourceCandidateCommit", "reviewCandidateCommit", "assurance", "snapshotId"], "private local dispatch evidence");
      } catch {
        return "Critic packet private local dispatch snapshot does not bind the exact immutable dispatch record";
      }
      const binding = {
        schema: localDispatchEvidence.schema,
        taskId: localDispatchEvidence.taskId,
        recordPath: localDispatchEvidence.recordPath,
        recordSha256: localDispatchEvidence.recordSha256,
        sourceCandidateCommit: localDispatchEvidence.sourceCandidateCommit,
        reviewCandidateCommit: localDispatchEvidence.reviewCandidateCommit,
        ...(legacyForm ? {} : { assurance: localDispatchEvidence.assurance }),
      };
      const packetCandidate = bound.packet.candidate?.commit;
      const expectedPath = `evidence/dispatch-record-${addendum.taskId}.json`;
      let sourceRecord;
      try { sourceRecord = parseStrictJson(recordBytes); }
      catch { return "Critic packet private local dispatch snapshot does not bind the exact immutable dispatch record"; }
      if (localDispatchEvidence.schema !== "pipeline.local-dispatch-evidence.v1"
        || localDispatchEvidence.taskId !== addendum.taskId
        || sourceRecord?.taskId !== addendum.taskId
        || localDispatchEvidence.recordPath !== expectedPath
        || localDispatchEvidence.recordSha256 !== digest(recordBytes)
        || localDispatchEvidence.sourceCandidateCommit !== addendum.candidateCommit
        || localDispatchEvidence.sourceCandidateCommit !== sourceRecord?.candidateCommit
        || localDispatchEvidence.reviewCandidateCommit !== addendum.reviewCandidateCommit
        || localDispatchEvidence.reviewCandidateCommit !== packetCandidate
        || (!legacyForm && localDispatchEvidence.assurance !== null && localDispatchEvidence.assurance !== "orchestrator-attested")
        || localDispatchEvidence.snapshotId !== sha256Canonical(binding)
        || bound.packet.request?.taskId !== addendum.taskId
        || !Array.isArray(bound.packet.references)
        || bound.packet.references.some((reference) => reference?.path === expectedPath)) {
        return "Critic packet private local dispatch snapshot does not bind the exact immutable dispatch record";
      }
      gitRead(["merge-base", "--is-ancestor", localDispatchEvidence.sourceCandidateCommit,
        localDispatchEvidence.reviewCandidateCommit]);
      return null;
    }
    const blobOid = gitRead(["rev-parse", "--verify", `${addendum.reviewCandidateCommit}:${addendum.recordPath}`]);
    if (!bound.packet.references?.some((reference) => reference.kind === "evidence"
      && reference.path === addendum.recordPath && reference.candidateBlobOid === blobOid)
      || !Buffer.from(readGitBlob(blobOid)).equals(recordBytes)) {
      return "Critic packet does not bind the exact immutable dispatch record as reviewed evidence";
    }
    return null;
  } catch (error) { return `consumed Critic receipt is unavailable or invalid (${error.code ?? "readback"})`; }
}

export function legacySchema(record) {
  return record?.schema === undefined || record?.schema === "pipeline.dispatch-record.v1" || record?.schema === "pipeline.dispatch-evidence.v1" || record?.schema === LEGACY_DISPATCH_RECORD_SCHEMA;
}

export function readCommitChangedPaths(root, commits, { execFile = execFileSync } = {}) {
  if (!Array.isArray(commits)) throw new Error("criticSkip commits must be an array for path verification");
  const paths = new Set();
  for (const sha of commits) {
    const output = execFile("git", ["diff-tree", "--root", "--no-commit-id", "--no-renames", "--name-only", "-r", "-z", sha], {
      cwd: root, encoding: "buffer", maxBuffer: 32 * 1024 * 1024,
    });
    for (const path of Buffer.from(output).toString("utf8").split("\0").filter(Boolean)) paths.add(path);
  }
  return [...paths].sort();
}

// N13 (Toolbox, 2026-10-29): admission has two routes, and the refusal named only the first. A later Critic round carries the
// task id of the first delivery; a candidate that descends from that delivered record is admitted without any new record.
export const DESCENDANT_ROUTE_HINT = "a later Critic round carries the task id of its first delivery: a review candidate that descends from a delivered Goldfish record (authored-commit or orchestrator-attested) with the SAME task id is admitted without a new record, so do not invent a task id per round.";

const DESCENDANT_TASK_ID_SEARCH_LIMIT = 25;

export function descendantTaskIdsOfDeliveredRecords(root, records, candidateCommit, options) {
  const found = new Set();
  for (const record of records.slice(-DESCENDANT_TASK_ID_SEARCH_LIMIT)) {
    try { if (verifyCandidateDescendsFromRecord(root, record.candidateCommit, candidateCommit, options).ok) found.add(record.taskId); }
    catch { /* a record whose ancestry cannot be read names no suggestion */ }
  }
  return [...found].sort();
}

export function historicalAdmission(root, currentTarget) {
  if (typeof root !== "string" || typeof currentTarget.baseCommit !== "string") return null;
  const observed = readHistoricalFreshReviewAdmission({repository:root,currentTarget});
  return observed.status === "authorized" ? observed : null;
}

export const SIGNED_QUALITY_PACKAGE_SCHEMA = "pipeline.signed-quality-package.v1";

export const QUALITY_PACKAGE_COMMIT_AUTHORIZATION_SCHEMA = "pipeline.signed-quality-package-commit-authorization.v1";

export const QUALITY_PACKAGE_POLICY_PATH = "project/critical-human-proof.json";

/** Pure lexical contract only; physicalQualityPackageFile still performs all filesystem admission. */
export function isCanonicalPhysicalQualityPackagePath(path, pathFlavor = process.platform === "win32" ? "win32" : "posix") {
  const pathApi = pathFlavor === "win32" ? win32 : pathFlavor === "posix" ? posix : null;
  if (!pathApi || typeof path !== "string" || !pathApi.isAbsolute(path) || pathApi.resolve(path) !== path || /[\u0000-\u001f]/u.test(path)) return false;
  if (pathFlavor === "posix" && path.includes("\\")) return false;
  if (pathFlavor === "win32" && path.includes("/")) return false;
  return true;
}

/** Closed filesystem grammar shared by the command classifier and CLI. */
export function physicalQualityPackageFile(path, root, maxBytes) {
  try {
    if (!isCanonicalPhysicalQualityPackagePath(path) || !isAbsolute(path) || resolve(path) !== path) return false;
    const rel = relative(root, path);
    if (!rel || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return false;
    let cursor = parse(path).root;
    const parts = relative(cursor, path).split(sep);
    for (let i = 0; i < parts.length; i++) {
      cursor = join(cursor, parts[i]);
      const st = lstatSync(cursor);
      if (st.isSymbolicLink() || (i < parts.length - 1 && !st.isDirectory())) return false;
      if (i === parts.length - 1 && (!st.isFile() || st.nlink !== 1 || st.size === 0 || st.size > maxBytes)) return false;
    }
    return realpathSync(path) === path;
  } catch { return false; }
}

export const SQP_SHA256 = /^[a-f0-9]{64}$/u;

export const SQP_OID = /^[a-f0-9]{40,64}$/u;

export const sqpOwn = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export const sqpDigest = (value) => createHash("sha256").update(value, "utf8").digest("hex");

export const sqpFail = (code) => ({ ok: false, code });

/**
 * Operator hotfix 11: compare physical identities, not spellings. Git for Windows reports `D:/Dev/repo`
 * while Node's resolve() spells the same directory `D:\Dev\repo` (drive/folder case may differ too), so a
 * string comparison of a Git-reported path with a Node-resolved path can never succeed on win32. Both sides
 * go through realpath; case is folded on win32 only (NTFS is case-insensitive, while a case-sensitive POSIX
 * filesystem must keep distinguishing /a/B from /a/b). Fails closed on any error or non-absolute input.
 */
export function gitReportedPathIsSamePhysicalPath(gitReportedPath, nodePath) {
  try {
    if (typeof gitReportedPath !== "string" || gitReportedPath === "" || !isAbsolute(gitReportedPath)) return false;
    const identity = (path) => (process.platform === "win32" ? realpathSync(resolve(path)).toLocaleLowerCase("en-US") : realpathSync(resolve(path)));
    return identity(gitReportedPath) === identity(nodePath);
  } catch { return false; }
}

/**
 * Operator hotfix 11 (part 2): the POSIX mode-bit privacy term of the receipt checks applies only where the platform has mode
 * bits (Spec 21.4 platform parity, register K3-10). Node reports every regular file on native Windows as mode 0o666 whatever
 * mode was requested at creation, so `mode & 0o077` can never be 0 there and every receipt this module wrote itself would be
 * refused. Only this one term is skipped on win32; every other receipt check stays exactly as it was (regular file, no symlink,
 * nlink 1, size bounds, name and schema, the proof verified against the committed trust policy, the staged-index binding).
 * Windows privacy of the receipt directory relies on the user-profile and `.git` ACLs (documented in the hotfix README), and the
 * receipt's authority never rested on file privacy: it is re-verified by signature and index equality on every read.
 * `platform` is injectable for tests only; every production call site uses the default.
 */
export function receiptModeBitsRefused(mode, platform = process.platform) {
  if (platform === "win32") return false;
  return !Number.isInteger(mode) || (mode & 0o077) !== 0;
}

export function runGit(root, args, input = undefined) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`QUALITY-PACKAGE-GIT-${args[0]}`);
  return result.stdout;
}

export function safeRepositoryPath(value) {
  if (typeof value !== "string" || value.length === 0 || /[\u0000-\u001f\\]/u.test(value) || value.startsWith("/") || /^[A-Za-z]:/u.test(value)) return false;
  const parts = value.split("/");
  return parts.every((part) => part !== "" && part !== "." && part !== "..") && parts[0] !== ".git";
}

function packagePayload(record) {
  return { schema: record.schema, baseCommit: record.baseCommit, unifiedDiff: record.unifiedDiff, expectedDigests: record.expectedDigests };
}

export function qualityPackageIntentSha256(record) { return sqpDigest(canonical(packagePayload(record))); }

export function changedPathsFromPatch(unifiedDiff) {
  const paths = [];
  for (const line of unifiedDiff.split("\n")) {
    if (!line.startsWith("+++ ")) continue;
    const target = line.slice(4);
    if (!target.startsWith("b/") || target === "/dev/null") return null;
    const path = target.slice(2);
    if (!safeRepositoryPath(path) || paths.includes(path)) return null;
    paths.push(path);
  }
  return paths.length > 0 ? paths.sort() : null;
}

export function authorizationDirectory(root) {
  try { return join(runGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(), "agent-pipeline", "signed-quality-packages", "commit-authorizations"); }
  catch { return null; }
}

export const HISTORICAL_FRESH_REVIEW_REQUEST_SCHEMA='pipeline.historical-fresh-review-request.v1';

const INVENTORY_SCHEMA='pipeline.historical-fresh-review-inventory.v1';

export const SCOPE='fresh-review-admission-only';

const HFR_OID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

const handles=new WeakMap();

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export const hfrDigest=value=>sha(canonical(value));

export const serialized=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

export const own=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));

export function fail(code){const error=new Error(code);error.code=code;throw error;}

export function unavailable(code){return {status:'unavailable',code,qualification:'unknown',scope:SCOPE};}

function git(root,args){return execFileSync('git',args,{cwd:root,encoding:'buffer',shell:false,timeout:5000,maxBuffer:4*1024*1024,env:Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/iu.test(key)))});}

function text(root,args){return git(root,args).toString('utf8').trim();}

function safePath(root,path){
  if(typeof path!=='string'||!path||isAbsolute(path)||path.includes('\\')||path.split('/').some(part=>!part||part==='.'||part==='..'))fail('HFR-PATH');
  let cursor=root;
  for(const part of path.split('/')){cursor=join(cursor,part);if(lstatSync(cursor).isSymbolicLink())fail('HFR-ALIAS');}
  const absolute=realpathSync(cursor),rel=relative(root,absolute);
  if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))fail('HFR-PATH');
  return absolute;
}

export function file(root,path,max=1048576){
  const absolute=safePath(root,path),before=lstatSync(absolute);
  if(!before.isFile()||before.nlink!==1||before.size>max)fail('HFR-PHYSICAL-FILE');
  const bytes=readFileSync(absolute),after=lstatSync(absolute);
  if(before.dev!==after.dev||before.ino!==after.ino||before.size!==after.size||before.mtimeMs!==after.mtimeMs||after.nlink!==1)fail('HFR-FILE-DRIFT');
  return {bytes,fact:{path,sha256:sha(bytes),byteLength:bytes.length,mode:after.mode&0o777,device:after.dev,inode:after.ino}};
}

export function context(repository,currentTarget){
  const root=realpathSync(resolve(repository));
  if(!own(currentTarget,['kind','taskId','baseCommit','candidateCommit'])||!['admitted-dispatch','signed-quality-import'].includes(currentTarget.kind)
    ||typeof currentTarget.taskId!=='string'||!currentTarget.taskId||currentTarget.taskId.length>160||/[\u0000-\u001f\u007f]/u.test(currentTarget.taskId)||![currentTarget.baseCommit,currentTarget.candidateCommit].every(value=>HFR_OID.test(value)))fail('HFR-TARGET');
  const commit=text(root,['rev-parse','HEAD']),tree=text(root,['rev-parse','HEAD^{tree}']);
  if(commit!==currentTarget.candidateCommit||text(root,['cat-file','-t',commit])!=='commit')fail('HFR-CANDIDATE');
  const baseType=text(root,['cat-file','-t',currentTarget.baseCommit]);
  if(baseType==='commit')git(root,['merge-base','--is-ancestor',currentTarget.baseCommit,commit]);
  else if(baseType!=='tree'||text(root,['hash-object','-t','tree','--stdin'])!==currentTarget.baseCommit)fail('HFR-BASE');
  const common=realpathSync(resolve(root,text(root,['rev-parse','--git-common-dir'])));
  const repositoryFingerprint=derivePoGateRepositoryFingerprint({gitCommonDir:common,primaryRoot:root});
  return {root,common,repositoryFingerprint,target:{...currentTarget,candidateTree:tree},key:hfrDigest({repositoryFingerprint,currentTarget})};
}

function authoritySources(ctx){
  const authority=validatePoGateAuthorityForRepository({repoRoot:ctx.root});
  if(!authority.ok||typeof authority.value?.planPath!=='string')fail('HFR-PLAN-AUTHORITY-UNAVAILABLE');
  const statePath=resolveAuthorityArtifactPath('state',{rootDir:ctx.root}).relPath;
  if(typeof statePath!=='string')fail('HFR-STATE-UNAVAILABLE');
  const stateFile=file(ctx.root,statePath),state=JSON.parse(stateFile.bytes);
  const featureId=state.activeFeature?.id;
  if(typeof featureId!=='string'||state.activeFeature.planPath!==authority.value.planPath)fail('HFR-FEATURE');
  const plan=file(ctx.root,authority.value.planPath),spec=file(ctx.root,authority.value.specPath);
  const bound=validatePoGateAuthorityForRepository({repoRoot:ctx.root,expectedPlanSha256:plan.fact.sha256,expectedSpecSha256:spec.fact.sha256});
  if(!bound.ok||bound.value?.repositoryFingerprint!==ctx.repositoryFingerprint)fail('HFR-PLAN-AUTHORITY-UNAVAILABLE');
  const mode=readHumanApprovalMode(ctx.root);
  if(!['signature','chat'].includes(mode.mode)||!['default','pipeline.user.yaml'].includes(mode.source))fail('HFR-MODE-UNAVAILABLE');
  const sourceComposition=['./historical-fresh-review-admission.mjs','./po-approval-proof.mjs','./chat-gate-ceremony.mjs','./critical-human-proof-policy.mjs','./po-gate-authority.mjs','../scripts/check-critic-skip-coverage.mjs','./critic-skip-coverage-range.mjs','./critic-runner-manifest-parity.mjs','../scripts/critic-packet-preflight.mjs','./critic-packet-checkout.mjs','../scripts/po-human-approval.mjs','./po-human-approval-ceremony-core.mjs','./po-human-approval-commands-core.mjs','./review-admission-read.mjs','./po-human-approval-read.mjs','./critical-human-proof-policy-read.mjs','./po-gate-authority-read.mjs'].map(path=>({path,sha256:sha(readFileSync(fileURLToPath(new URL(path,import.meta.url))))}));
  return {featureId,plan:plan.fact,spec:spec.fact,state:stateFile.fact,authority:bound.value,mode,sourceCompositionSha256:hfrDigest(sourceComposition),policyRevision:'m4-'+hfrDigest({authority:bound.value,mode}).slice(0,24)};
}

export function observe(ctx){
  const dir=safePath(ctx.root,'evidence');
  const catalogue=readdirSync(dir,{withFileTypes:true}).filter(entry=>/^dispatch-record-.+\.json$/u.test(entry.name)).map(entry=>entry.name).sort();
  if(catalogue.length>512)fail('HFR-INVENTORY-BOUND');
  let totalBytes=0;
  const entries=catalogue.map(name=>{
    const path='evidence/'+name,{bytes,fact}=file(ctx.root,path);
    totalBytes+=bytes.length;if(totalBytes>8*1024*1024)fail('HFR-INVENTORY-BYTE-BOUND');
    let record=null,defectCodes=[];
    try{record=JSON.parse(bytes);}catch{defectCodes=['record-json-shape'];}
    if(record?.schema===DISPATCH_RECORD_SCHEMA){try{validateDispatchRecord(record);}catch{defectCodes=['record-v4-shape'];}}
    else if(record?.schema===PREVIOUS_DISPATCH_RECORD_SCHEMA){try{validatePreviousDispatchRecord(record);}catch{defectCodes=['record-v3-shape'];}}
    else if(record?.schema===LEGACY_DISPATCH_RECORD_SCHEMA){try{validateLegacyDispatchRecord(record);}catch{defectCodes=['record-v2-shape'];}}
    else if(record!==null&&!['pipeline.dispatch-record.v1','pipeline.dispatch-evidence.v1',undefined].includes(record?.schema))defectCodes=['record-schema-unsupported'];
    let historical=false,anchorBlob=null;
    if(defectCodes.length&&record?.taskId!==ctx.target.taskId){
      try{
        const row=text(ctx.root,['ls-tree',ctx.target.baseCommit,'--',path]);
        const match=/^(100644|100755) blob ([a-f0-9]{40,64})\t/u.exec(row);
        if(match&&match[1]===((fact.mode&0o111)?'100755':'100644')&&git(ctx.root,['cat-file','blob',match[2]]).equals(bytes)){historical=true;anchorBlob=match[2];}
      }catch{ /* Membership remains unproven and therefore unlisted/blocking. */ }
    }
    return {...fact,taskId:typeof record?.taskId==='string'&&record.taskId.length<=160?record.taskId:null,recordSchema:typeof record?.schema==='string'&&record.schema.length<=160?record.schema:null,defectCodes,historical,anchorBlob,qualification:'unknown'};
  });
  return {schema:INVENTORY_SCHEMA,repositoryFingerprint:ctx.repositoryFingerprint,target:ctx.target,scope:SCOPE,qualification:'unknown',entries,sources:authoritySources(ctx)};
}

export function makeHandle(ctx,snapshot,dir){const handle=Object.freeze({});handles.set(handle,{ctx,snapshot,dir,inventorySha256:sha(serialized(snapshot))});return handle;}

export function readSnapshot(dir){const raw=file(dir,'inventory.json').bytes,snapshot=JSON.parse(raw);if(!raw.equals(serialized(snapshot)))fail('HFR-INVENTORY-BYTE-DRIFT');return snapshot;}

export function live(handle,repository){
  const retained=handles.get(handle);
  if(!retained||retained.ctx.root!==realpathSync(resolve(repository)))fail('HFR-HANDLE');
  const {kind,taskId,baseCommit,candidateCommit}=retained.ctx.target;
  const ctx=context(repository,{kind,taskId,baseCommit,candidateCommit});
  if(canonical(observe(ctx))!==canonical(retained.snapshot))fail('HFR-INVENTORY-DRIFT');
  return retained;
}

export function requestFor(retained){
  const {snapshot,inventorySha256}=retained,subject={scope:SCOPE,qualification:'unknown',repositoryFingerprint:snapshot.repositoryFingerprint,inventorySha256,target:snapshot.target};
  const approvalIntent=createPoApprovalIntent({kind:'historical-fresh-review',featureId:snapshot.sources.featureId,planSha256:snapshot.sources.plan.sha256,specSha256:snapshot.sources.spec.sha256,candidate:{commit:snapshot.target.candidateCommit,tree:snapshot.target.candidateTree},policyRevision:snapshot.sources.policyRevision,subjectSha256:hfrDigest(subject),decision:'approve-fresh-review'});
  return {schema:HISTORICAL_FRESH_REVIEW_REQUEST_SCHEMA,subject,approvalIntent,intentSha256:approvalIntent.sha256,historicalDebtCount:snapshot.entries.filter(entry=>entry.historical).length};
}

export function readHistoricalFreshReviewApproval({repository,inventoryHandle}={}){
  try{
    const retained=live(inventoryHandle,repository);if(!retained.dir)fail('HFR-SNAPSHOT-UNPUBLISHED');
    const request=requestFor(retained);
    const recorded=JSON.parse(file(retained.dir,'request.json').bytes);
    if(canonical(recorded)!==canonical(request))fail('HFR-REQUEST-DRIFT');
    let authoritySha256,basis;
    if(retained.snapshot.sources.mode.mode==='chat'){
      const raw=file(retained.dir,'chat-approval.json').bytes,receipt=JSON.parse(raw);
      if(!own(receipt,['schema','intentSha256','subjectSha256','basis'])||receipt.schema!=='pipeline.historical-fresh-review-chat-receipt.v1'||receipt.intentSha256!==request.intentSha256||receipt.subjectSha256!==request.approvalIntent.value.subjectSha256||receipt.basis!=='chat-attributed-unattested')fail('HFR-CHAT-DRIFT');
      authoritySha256=sha(raw);basis=receipt.basis;
    }else{
      const selected=resolvePoKeyDirectory({repoRoot:retained.ctx.root});
      if(selected.status!=='resolved')fail('HFR-EXTERNAL-AUTHORITY-UNAVAILABLE');
      const external=realpathSync(resolve(selected.directory)),rel=relative(retained.ctx.root,external);
      if(rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))fail('HFR-EXTERNAL-AUTHORITY-UNAVAILABLE');
      const trustPolicy=JSON.parse(file(external,'trust-policy.json').bytes);
      const proof=JSON.parse(file(external,`proof-${request.intentSha256}.json`).bytes);
      const verified=verifyPoApprovalProof({intent:request.approvalIntent,trustPolicy,proof});
      if(!verified.verified)fail(verified.code);
      authoritySha256=hfrDigest({trustPolicy,proof});basis='signature';
    }
    live(inventoryHandle,repository);
    return {status:'authorized',inventoryHandle,inventorySha256:retained.inventorySha256,authoritySha256,basis,scope:SCOPE,qualification:'unknown',target:structuredClone(retained.snapshot.target),repositoryFingerprint:retained.ctx.repositoryFingerprint};
  }catch(error){return unavailable(error.code??'HFR-APPROVAL-UNAVAILABLE');}
}

/** Noncreating production lookup; source observations are always recomputed. */
export function readHistoricalFreshReviewAdmission({repository,currentTarget}={}){
  try{
    const ctx=context(repository,currentTarget),dir=readLocation(ctx),snapshot=readSnapshot(dir);
    if(canonical(snapshot)!==canonical(observe(ctx)))fail('HFR-INVENTORY-DRIFT');
    const handle=makeHandle(ctx,snapshot,dir),approval=readHistoricalFreshReviewApproval({repository,inventoryHandle:handle});
    if(approval.status!=='authorized')return approval;
    return {...approval,entries:structuredClone(snapshot.entries.filter(entry=>entry.historical)),sourceRepository:ctx.root};
  }catch(error){return unavailable(error.code??'HFR-ADMISSION-UNAVAILABLE');}
}

function readPrivateDirectory(path){
  const info=lstatSync(path);
  if(!info.isDirectory()||info.isSymbolicLink()||realpathSync(path)!==path)fail('HFR-CONTROL');
  if(process.platform==='win32'){
    if(assessWindowsPrivatePath(path).status!=='secure')fail('HFR-WINDOWS-UNAVAILABLE');
  }else if((info.mode&0o077)!==0)fail('HFR-CONTROL');
  return path;
}

/** Noncreating location of the retained inventory directory: the same checks as the creating variant, without its creation branch. */
function readLocation(ctx){
  const pipeline=join(ctx.common,'agent-pipeline');readPrivateDirectory(pipeline);
  const store=join(pipeline,'historical-fresh-review');readPrivateDirectory(store);
  const dir=join(store,ctx.key);readPrivateDirectory(dir);
  return dir;
}

export const RESIDUAL_ACCEPTANCE_BASIS = "po-acceptance-of-residual-minor-findings";

// D227 (N45): the basis of a receipt whose accepted findings include a MAJOR one; the fragment then also carries `reasonClass`.
export const RESIDUAL_ACCEPTANCE_CLASS_BASIS = "po-acceptance-of-residual-findings-with-reason-class";

export const CVL_OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export const PACKET = /^[a-f0-9]{32}$/u;

export function cvlFail(code, message) { const error = new Error(message); error.code = code; throw error; }

export function exact(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)); }

export function candidate(value) { return exact(value, ["commit", "tree"]) && CVL_OID.test(value.commit ?? "") && CVL_OID.test(value.tree ?? ""); }

export function bytesSha256(value) { return createHash("sha256").update(value).digest("hex"); }

/** Derived id of one open Critic finding (verdict findings carry no id of their own). */
export function residualFindingId(finding) {
  return sha256(canonicalJson(finding));
}

// A failed receipt qualifies only through a PO acceptance bound to the exact open findings, all minor.
// Returns the record fragment, or null (the caller keeps CVL-CRITIC-FAILED) on any shortfall.
function residualAcceptanceOutcome({ common, criticPacketId, critic, criticReceiptSha256 }, deps) {
  const acceptance = deps.residualAcceptance;
  if (acceptance === undefined || acceptance === null || typeof deps.verifyResidualAcceptanceFn !== "function") return { fragment: null, refusalCode: null };
  try {
    const readOpen = deps.readOpenFindingsFn ?? (({ controlRoot, packetId }) => readConsumedCandidateResult({ controlRoot, packetId }).result.verdict.findings);
    const open = readOpen({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId: criticPacketId });
    if (!Array.isArray(open) || open.length === 0 || open.length !== critic.findingCount
      || !open.every(finding => finding !== null && typeof finding === "object" && (finding.severity === "minor" || finding.severity === "major"))) return { fragment: null, refusalCode: "RESIDUAL-OPEN-FINDINGS-INVALID" };
    const classRefusal = residualReasonClassRefusal(open, acceptance.reasonClass);
    if (classRefusal !== null) return { fragment: null, refusalCode: `RESIDUAL-PROOF-${classRefusal}` };
    const withMajor = open.some(finding => finding.severity === "major");
    const expected = open.map(finding => ({ id: residualFindingId(finding), severity: finding.severity }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (acceptance.candidate?.commit !== critic.candidate.commit || acceptance.candidate?.tree !== critic.candidate.tree
      || acceptance.criticReceiptSha256 !== criticReceiptSha256
      || canonicalJson(acceptance.findings) !== canonicalJson(expected)) return { fragment: null, refusalCode: "RESIDUAL-PROOF-BINDING-MISMATCH" };
    const verdict = deps.verifyResidualAcceptanceFn({ acceptance, candidate: { ...critic.candidate }, criticReceiptSha256, findings: expected,
      ...(acceptance.reasonClass === undefined ? {} : { reasonClass: acceptance.reasonClass }) });
    if (verdict?.authorized !== true || typeof verdict.mode !== "string" || verdict.mode.length === 0) {
      return { fragment: null, refusalCode: typeof verdict?.code === "string" && verdict.code.length > 0 ? verdict.code : null };
    }
    const fragment = Object.freeze(withMajor
      ? { basis: RESIDUAL_ACCEPTANCE_CLASS_BASIS, mode: verdict.mode, acceptanceSha256: bytesSha256(canonicalJson(acceptance)), findings: expected, reasonClass: acceptance.reasonClass }
      : { basis: RESIDUAL_ACCEPTANCE_BASIS, mode: verdict.mode, acceptanceSha256: bytesSha256(canonicalJson(acceptance)), findings: expected });
    return { fragment, refusalCode: null };
  } catch { return { fragment: null, refusalCode: "RESIDUAL-READ-FAILED" }; }
}

/**
 * C110-B1: shared residual-acceptance verifier for a consumed Critic receipt (including passed rounds with open minors
 * under feature/epic close, where readBoundConsumedCriticReceipt keeps bound.residual null to preserve passing receipts).
 */
export function verifyResidualAcceptanceOutcome({ gitCommonDir, criticPacketId, critic, criticReceiptSha256 }, deps = {}) {
  if (typeof gitCommonDir !== "string" || gitCommonDir.length === 0 || !critic || typeof critic !== "object" || typeof criticReceiptSha256 !== "string") {
    return { fragment: null, refusalCode: "RESIDUAL-INPUT-INVALID" };
  }
  return residualAcceptanceOutcome({ common: resolve(gitCommonDir), criticPacketId, critic, criticReceiptSha256 }, deps);
}

/**
 * Read a consumed Critic receipt from its private packet and prove that the
 * receipt is the receipt for that packet's exact candidate and diff.  A
 * syntactically valid receipt on its own is deliberately insufficient: the
 * packet journal is the authority that makes it a completed, fresh review.
 */
export function readBoundConsumedCriticReceipt({ gitCommonDir, criticPacketId, candidate: sourceCandidate }, deps = {}) {
  if (typeof gitCommonDir !== "string" || gitCommonDir.length === 0 || !PACKET.test(criticPacketId ?? "") || !candidate(sourceCandidate)) {
    cvlFail("CVL-INPUT", "Critic/Verify lifecycle input is invalid.");
  }
  const common = resolve(gitCommonDir);
  const readReceipt = deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt;
  let consumed;
  try { consumed = readReceipt({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId: criticPacketId }); }
  catch (error) { cvlFail("CVL-CRITIC-UNAVAILABLE", `No consumed private Critic receipt is available for this packet (${error?.code ?? "unavailable"}).`); }
  const critic = consumed?.receipt;
  const packet = consumed?.packet;
  try { validateSessionCriticReceipt(critic); }
  catch { cvlFail("CVL-CRITIC-INVALID", "Private Critic receipt is malformed."); }
  if (!packet || packet.packetId !== criticPacketId || critic.packetId !== criticPacketId
    || !packetDigestMatches(packet, critic.packetDigest)
    || packet.candidate?.base !== critic.candidate.base || packet.candidate?.commit !== critic.candidate.commit
    || packet.candidate?.tree !== critic.candidate.tree || packet.diff?.base !== critic.reviewRange.base
    || packet.diff?.commit !== critic.reviewRange.commit || packet.diff?.sha256 !== critic.reviewRange.diffSha256) {
    cvlFail("CVL-CRITIC-PACKET-MISMATCH", "Private Critic receipt is not bound to its consumed packet.");
  }
  // C33A: a receipt with the PO exception fragment passes only while its bound approval verifies (present, unaltered, for this packet and range, unexpired); it is never read as a Critic pass.
  const poException = critic.poException === undefined ? null
    : requireCriticPoException({ receipt: critic, packetId: criticPacketId, envelopes: readCriticPoExceptionEnvelopes(common), now: deps.now, featureId: deps.featureId });
  const failedReceipt = critic.reviewPass !== true;
  if (failedReceipt && (deps.residualAcceptance === undefined || deps.residualAcceptance === null)) {
    cvlFail("CVL-CRITIC-FAILED", "Critic findings remain unresolved; Verify cannot attest this candidate. Correct them through a dispatch and run a Critic delta round on the new candidate; only minor findings, or a major no commit can correct, can instead get a PO residual acceptance (pipeline-state.mjs approve-residual-acceptance, the PO's own attended step), and a statement in chat is not one.");
  }
  if (critic.candidate.commit !== sourceCandidate.commit || critic.candidate.tree !== sourceCandidate.tree
    || critic.reviewRange.commit !== sourceCandidate.commit) cvlFail("CVL-CRITIC-STALE", "Private Critic receipt is not bound to the Verify candidate. If only administration and documentation paths changed since the reviewed commit, run the Verify again with --critic-evidence-feature-id <feature>, which carries the Critic across exactly those paths. A change to the root README is content by design (the product front page, outside that closed set) and needs a new Critic round.");
  const criticReceiptSha256 = bytesSha256(canonicalJson(critic));
  let residual = null;
  if (failedReceipt) {
    const outcome = residualAcceptanceOutcome({ common, criticPacketId, critic, criticReceiptSha256 }, deps);
    residual = outcome.fragment;
    if (residual === null) {
      // N36 + C34-RES: surface the exact verifier refusal code alongside the repair so post-close or expiry causes are never masked.
      if (deps.residualAcceptance !== undefined && deps.residualAcceptance !== null) {
        const causeClause = outcome.refusalCode ? ` (cause: ${outcome.refusalCode})` : "";
        cvlFail("CVL-CRITIC-FAILED", `Critic findings remain unresolved and the recorded PO residual acceptance no longer verifies${causeClause} (most often it has expired, the signature window is short, or it does not match the open findings); capture it again with pipeline-state.mjs approve-residual-acceptance --by <name> --critic-packet ${criticPacketId} and approve it again, then retry`);
      }
      cvlFail("CVL-CRITIC-FAILED", "Critic findings remain unresolved; Verify cannot attest this candidate. Correct them through a dispatch and run a Critic delta round on the new candidate; only minor findings, or a major no commit can correct, can instead get a PO residual acceptance (pipeline-state.mjs approve-residual-acceptance, the PO's own attended step), and a statement in chat is not one.");
    }
  }
  const roleRoute = criticRouteVerdict({ gitCommonDir: common, criticPacketId, critic, criticReceiptSha256 }, deps);
  return Object.freeze({ packet, critic, criticReceiptSha256, roleRoute, residual, poException });
}

const CRITIC_HOST_OBSERVATION_SCHEMA = "pipeline.critic-host-observation.v1";

const ROUTE_RUNNERS = new Set(["claude", "codex", "antigravity"]);

// Typed `unavailable` verdicts shared by every reader. The reason codes mirror the role-route
// preflight vocabulary (R4-1); they are restated here because this reader is a separate seam.
export const ROUTE_NO_OBSERVATION = Object.freeze({ state: "unavailable", reasonCode: "RRP-NO-HOST-OBSERVATION", evidence: "" });

/**
 * Route verdict for the Critic behind a bound receipt (R4-2 / R4-12). REPORT-ONLY
 * per PO decision BD: with no host observation (no `deps.readCriticHostObservationFn`,
 * or one returning null) the verdict is a typed `unavailable` and nothing is refused,
 * so today's close outcome is unchanged. Only an observation that is SUPPLIED and
 * fails to prove a native, hook-recorded, per-call read-only Critic bound to this
 * exact packet and receipt is refused: forged or incomplete evidence never counts as
 * native. A `fallback-self-dispatch` observation is refused as fallback evidence.
 * The verdict is returned alongside the receipt and is never folded into the
 * private receipt bytes.
 */
function criticRouteVerdict({ gitCommonDir, criticPacketId, critic, criticReceiptSha256 }, deps) {
  const readObservation = deps.readCriticHostObservationFn;
  if (readObservation === undefined || readObservation === null) return ROUTE_NO_OBSERVATION;
  let observed;
  try { observed = readObservation({ gitCommonDir, criticPacketId }); }
  catch { cvlFail("CVL-ROUTE-UNAVAILABLE", "The supplied Critic host observation reader failed."); }
  if (observed === undefined || observed === null) return ROUTE_NO_OBSERVATION;
  if (typeof observed !== "object" || Array.isArray(observed)) cvlFail("CVL-ROUTE-UNAVAILABLE", "The supplied Critic host observation is malformed.");
  if (observed.kind === "fallback-self-dispatch") cvlFail("CVL-FALLBACK-EVIDENCE", "A fallback self-dispatch result is not Critic gate evidence.");
  const { start, readOnly, terminal } = observed;
  const native = observed.schema === CRITIC_HOST_OBSERVATION_SCHEMA && observed.kind === "native"
    && ROUTE_RUNNERS.has(observed.runner) && observed.packetId === criticPacketId
    && start?.hookRecorded === true && typeof start.subagentId === "string" && start.subagentId.length > 0
    && readOnly?.perCallEnforced === true && Array.isArray(readOnly.writeToolCalls) && readOnly.writeToolCalls.length === 0
    && terminal?.hookRecorded === true && terminal.packetDigest === critic.packetDigest
    && terminal.receiptSha256 === criticReceiptSha256;
  if (!native) cvlFail("CVL-ROUTE-UNAVAILABLE", "The supplied host observation does not prove a native Critic for this packet and receipt.");
  return Object.freeze({ state: "native", reasonCode: "RRP-NATIVE-OBSERVED", evidence: sha256(canonicalJson(observed)) });
}
