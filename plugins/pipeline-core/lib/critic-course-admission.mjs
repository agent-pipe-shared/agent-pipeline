// SPDX-License-Identifier: SUL-1.0

import { readCriticReviewUnit, assertFeatureCriticReviewUnitOwnership, GenericCriticBatchError } from "./critic-generic-batch.mjs";
import { readDispatchBudgetLaunchObservation } from "./dispatch-budget-launch-observation.mjs";
import { validateCriticReviewHistory } from "./critic-review-lineage.mjs";
import { admitReviewAttempt, admitAuthenticatedReviewAttempt, CRITIC_DISPATCH_LIMITS, canonicalJson, sha256Canonical } from "./review-economy.mjs";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { readAcceptedDeliveryContract } from "./pipeline-state-accepted-contract-core.mjs";
import { readConsumedCriticCourseResult, readConsumedCourseClaimBinding } from "./critic-verify-lifecycle.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { derivePoGateRepositoryFingerprint } from "./po-gate-authority.mjs";
import { installEvidenceOnlyFollowerClassifier, validateCriticDiagnostic } from "./critic-diagnostic-evidence.mjs";
import { readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { administrationDocumentationOnlyCommit, featureBoundDirectoryIds, securityTriageReceiptOnlyCommit } from "./critic-evidence-carry.mjs"; // C73 S4d: a commit that only appends security triage receipts is evidence-only under the exports profile
import { locateCourseEvidenceGap } from "./course-evidence-gap.mjs";
import { isSpecAddendumPath } from "./spec-addendum.mjs";
import { bytes as projectAuthorityBytes, resolveProjectAuthorityPaths } from "./project-authority-read.mjs";
import { CRITIC_EXPORT_FILES, CriticCourseAdmissionError, DELTA_KEYS, FEATURE_ID, MODES, OID, PO_DECIDES, REPAIRS, REPAIRS_EXTRA, SHA256, SUCCESSOR_REPAIR_SENTENCE, artifact, courseEvidenceGapText, criticAddendumOnlyCommit, criticExportDirectoriesBound, criticExportOnlyCommit, deriveRegisteredCriticCourseSource, digest, exact, exactOptionalTrust, fail, gitBytes, goodEvidence, manifestAt, object, observedBlob, registeredArtifact, regularBlobAt, resolveRegisteredCriticCourseHistory, retainedV2, safe, withTrust } from "./critic-course-admission-support.mjs";

export { COURSE_EVIDENCE_GAP_CODES, CriticCourseAdmissionError, FEATURE_ID, courseEvidenceGapText, criticAddendumOnlyCommit, criticCourseParentDetail, criticCourseParentRepair, criticExportOnlyCommit, deriveRegisteredCourseBases, deriveRegisteredCriticCourseSource, resolveRegisteredCriticCourseHistory, resolveRetainedCriticCourseRecords } from "./critic-course-admission-support.mjs";

// The locator (read only, names the gap in a refusal text, decides nothing here) lives in its own file so the State writer can use it too.
export { locateCourseEvidenceGap };

Object.assign(REPAIRS_EXTRA, {
  // C72 W2-K1 (B9): this code used to end in "no sanctioned self-service recovery" (about an hour and a successor feature lost). The one cause is a registered evidence file whose bytes at the registration commit differ from the digest the manifest records.
  "CCA-EVIDENCE-DIGEST": "A file the feature manifest registers as evidence does not hold the bytes whose digest the manifest records (it was regenerated, edited or committed from another working tree after registration). Recovery, in order: (1) find the file: for each artifact of the manifest, compare git show <registration commit>:<path> with its sha256; (2) regenerate it with its producer (scripts/critic-diagnostic-evidence.mjs for diagnostic evidence, the Verify run for verify evidence) from the candidate; (3) register it again WITHOUT committing first (register-feature-package.mjs --add-diagnostic-evidence <path> or --add-verify-evidence <path>); (4) commit the artifact, its log and the manifest in ONE evidence-only commit and rerun the same preflight or critic-round prepare command with --registration-commit naming it. No new feature is needed.",
  "CCA-DETERMINISTIC-FAILED": "The registered targeted check for the candidate did not pass. Fix the failing check, regenerate the diagnostic evidence with scripts/critic-diagnostic-evidence.mjs, register it WITHOUT committing first (--add-diagnostic-evidence), commit the artifact, its log and the manifest in ONE evidence-only commit, then rerun critic-dispatch-preflight.mjs with --registration-commit naming it.",
  "CCA-DETERMINISTIC-SELECTION": "The delta request names a different set of diagnostic evidence than the one registered. Regenerate the delta request from the currently registered diagnostic evidence paths, then rerun critic-dispatch-preflight.mjs.",
  "CCA-DELTA-REQUIRED": "A retained review exists, so the next review must be a delta. Prepare and register a delta request for the candidate, then rerun critic-dispatch-preflight.mjs with its path.",
  "CCA-SUCCESSOR-OF": "The predecessor named with --successor-of must be a feature the State records as discarded (record it with discard-feature before the review) and, when the feature manifest declares supersedes, must be the same feature. Rerun critic-dispatch-preflight.mjs (or prepare-dispatch.mjs critic) with --successor-of <the discarded predecessor feature id>, or without the flag to review the feature as an ordinary course. The flag only names the predecessor: the review base must still be a strict ancestor of the commit that first added the feature manifest.",
  "CCA-REQUESTED-MODE": "The requested mode does not match the course: the first review is full, every later review is requested as a delta. A delta request that moves a trust boundary or is impact-ambiguous is admitted by the admission itself as an effective full round of the same course (RE-DELTA-FALLBACK-FULL): register it with register-feature-package.mjs --add-delta-request and pass --delta-request, never a full request. Rerun critic-dispatch-preflight.mjs with the mode the course history requires.",
});

/** Repair text for a CCA refusal code, an explicit no-route object naming who decides, or null for non-CCA input. */
export function criticCourseRepair(code, detail = null) {
  if (typeof code !== "string") return null;
  const gap = courseEvidenceGapText(code, detail);
  if (gap !== null) return gap;
  // C30F-G4: the plain text stays byte-identical; the one added sentence names the successor route and no feature.
  if (code === "CCA-MANIFEST-READ" && detail !== null && typeof detail === "object" && detail.declaresPredecessor === true) return `${REPAIRS[code]} ${SUCCESSOR_REPAIR_SENTENCE}`;
  if (Object.hasOwn(REPAIRS, code)) return REPAIRS[code];
  if (Object.hasOwn(REPAIRS_EXTRA, code)) return REPAIRS_EXTRA[code];
  if (!code.startsWith("CCA-")) return null;
  return Object.freeze({ route: "none", decidedBy: PO_DECIDES.has(code) ? "PO" : "Coordinator",
    reason: `No sanctioned self-service recovery exists for ${code}; the ${PO_DECIDES.has(code) ? "PO" : "Coordinator"} decides how the course proceeds.` });
}

const CLOSE_STATE_FILES = new Set(["project/pipeline-state.json", ".claude/pipeline-state.json"]);

const CLOSE_DOC_PATH = /^(?:docs|backlog)\/(?:[^/]+\/)*[^/]+\.md$/u;

/**
 * Candidate 16c (PO decision 2026-11-01, consumer finding): the feature close itself produces one commit that can only exist AFTER the last
 * Critic round (Result, backlog, handover, retrospective, the audit bundle, the lifecycle and the Verify evidence it binds), and a push
 * needs a Critic-bound Verify on it. Counted as a correction it made the push unreachable for every project that closes a feature and then
 * pushes. A commit is a close commit when it has one parent, is not empty, and every changed path is documentation or close evidence and
 * nothing else: a Markdown file under `docs/` or `backlog/`, anything under `specs/<feature>/` or `audit-bundles/<feature>/`, or the State
 * file. Added and modified files must be regular, non-executable blobs (no symlink, no mode change). Any other path -- source, tests,
 * configuration, agent or skill prompts, another feature's directory -- ends the classification and the commit stays a correction.
 */
export function criticCloseCommit(root, commit, featureId, readReceipt = readConsumedCandidateReceipt) {
  try {
    const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
    if (parents.length !== 2 || typeof featureId !== "string" || featureId === "") return false;
    const fields = gitBytes(root, ["diff", "--raw", "-z", "--no-renames", parents[1], commit, "--"], "CCA-RANGE-READ").toString("utf8").split("\0").filter(Boolean);
    if (fields.length === 0 || fields.length % 2 !== 0) return false;
    const specs = `specs/${featureId}/`;
    const bundles = `audit-bundles/${featureId}/`;
    const exports = new Map();
    for (let index = 0; index < fields.length; index += 2) {
      const meta = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AMD])$/u.exec(fields[index]);
      const path = fields[index + 1];
      if (!meta) return false;
      // The export subtree of a consumed Critic review is admitted only through the same receipt-bound check as an export-only commit
      // (`criticExportDirectoriesBound`), never by path alone: only added files, exactly the three export files of a packet whose
      // canonical consumed receipt they carry. The one-shot close exports the missing rounds itself, inside the one close commit
      // (PO tile 2026-11-10); refusing every such path made that close commit a correction and blocked the push of every one-shot
      // close (VEP-CVL-CARRY-CONTENT-CHANGED, Antigravity test run 2026-11-12).
      if (path.startsWith(`${specs}evidence/critic/`)) {
        const match = /^specs\/[^/]+\/evidence\/critic\/([a-f0-9]{32})\/([^/]+)$/u.exec(path);
        if (meta[3] !== "A" || meta[2] !== "100644" || !match || !CRITIC_EXPORT_FILES.includes(match[2])) return false;
        const key = `${specs}evidence/critic/${match[1]}`;
        if (!exports.has(key)) exports.set(key, { packetId: match[1], files: [] });
        exports.get(key).files.push(match[2]);
        continue;
      }
      // ADR-0095: a Spec addendum corrects what the Critic reviews against; it is content, never close evidence, so a commit that
      // adds or changes one stays a correction and the next round must cover it.
      if (isSpecAddendumPath(path)) return false;
      const inside = path.startsWith(specs) || path.startsWith(bundles);
      const isTelemetryCosts = path === "telemetry/costs.md" && (meta[3] === "A" || meta[3] === "M");
      if (!(inside || CLOSE_DOC_PATH.test(path) || CLOSE_STATE_FILES.has(path) || isTelemetryCosts)) return false;
      if (path.split("/").some((part) => part === "" || part === "." || part === "..")) return false;
      if (meta[3] !== "D" && meta[2] !== "100644") return false;
      if (meta[3] === "M" && meta[1] !== "100644") return false;
    }
    if (exports.size === 0) return true;
    // Lineage files of a review are bound to their export only by the export classifier's extended form (digest-named, manifest delta
    // recomputed); a close commit that carries an export must not become a way around that binding.
    const lineageAlongside = fields.some((field, index) => index % 2 === 1 && /^specs\/[^/]+\/evidence\/critic-lineage-[^/]+$/u.test(field));
    return !lineageAlongside && criticExportDirectoriesBound(root, commit, exports, readReceipt);
  } catch { return false; }
}

const CRITIC_EXPORT_PATH = /^specs\/([^/]+)\/evidence\/critic\/[a-f0-9]{32}\/[^/]+$/u;

/**
 * N27b / D206: which commits lie between a verified candidate and HEAD, and are all of them delivery tail? A commit is tail
 * when it only changes the calibrated handover file(s) ("handover"), or only adds the export of a consumed Critic review
 * ("critic-export", classified by `criticExportOnlyCommit` above -- no second classifier; the feature ids it is asked about
 * are the ones the commit's own export paths name, and the receipt binding inside it stays the real proof). One commit is
 * one kind: a commit mixing handover and export changes is not classified, and neither is a merge, a code change or an
 * empty range. `ok` is true only when EVERY commit in `verifiedCommit..headCommit` is tail; `offending` names the first that
 * is not. Never throws.
 */
export function classifyVerifiedDeliveryTail({ repoRoot, verifiedCommit, headCommit, handoverPaths, readReceipt = readConsumedCandidateReceipt }) {
  const refuse = (reason, offending = null) => Object.freeze({ ok: false, reason, offending, commits: Object.freeze([]) });
  try {
    if (!OID.test(verifiedCommit) || !OID.test(headCommit) || verifiedCommit === headCommit) return refuse("not-a-range");
    if (!Array.isArray(handoverPaths) || handoverPaths.some((path) => typeof path !== "string" || path === "")) return refuse("handover-unresolved");
    const root = realpathSync(repoRoot);
    gitBytes(root, ["merge-base", "--is-ancestor", verifiedCommit, headCommit], "CCA-RANGE-ANCESTRY");
    const rangeCommits = gitBytes(root, ["rev-list", "--reverse", `${verifiedCommit}..${headCommit}`], "CCA-RANGE-READ")
      .toString("utf8").trim().split("\n").filter(Boolean);
    if (rangeCommits.length === 0 || rangeCommits.length > 512 || rangeCommits.some((oid) => !OID.test(oid))) return refuse("range-unreadable");
    const handover = new Set(handoverPaths);
    const commits = [];
    for (const commit of rangeCommits) {
      const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
      if (parents.length !== 2) return refuse("merge-or-root-commit", commit);
      const changed = gitBytes(root, ["diff", "--name-only", "-z", "--no-renames", parents[1], commit, "--"], "CCA-RANGE-READ")
        .toString("utf8").split("\0").filter(Boolean);
      if (changed.length === 0) return refuse("empty-commit", commit);
      if (changed.every((path) => handover.has(path))) { commits.push(Object.freeze({ commit, kind: "handover" })); continue; }
      const featureIds = [...new Set(changed.map((path) => CRITIC_EXPORT_PATH.exec(path)?.[1]).filter(Boolean))];
      if (featureIds.length > 0 && criticExportOnlyCommit(root, commit, featureIds, readReceipt)) { commits.push(Object.freeze({ commit, kind: "critic-export" })); continue; }
      return refuse("not-delivery-tail", commit);
    }
    return Object.freeze({ ok: true, reason: null, offending: null, commits: Object.freeze(commits) });
  } catch (error) { return refuse(String(error?.code ?? error?.message ?? "unreadable")); }
}

function evidenceOnlyCommit(root, commit, manifestPath, featureId) {
  try {
    const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ")
      .toString("utf8").trim().split(/\s+/u);
    if (parents.length !== 2) return false;
    const changed = gitBytes(root, ["diff", "--name-only", "-z", parents[1], commit, "--"], "CCA-RANGE-READ")
      .toString("utf8").split("\0").filter(Boolean);
    if (!changed.includes(manifestPath)) return false;
    const before = manifestAt(root, parents[1], manifestPath).value;
    const after = manifestAt(root, commit, manifestPath).value;
    if (before.feature?.id !== featureId || after.feature?.id !== featureId) return false;
    const withoutEvidence = (value) => ({ ...value, artifacts: value.artifacts.filter((entry) => entry.class !== "candidate-evidence") });
    if (sha256Canonical(withoutEvidence(before)) !== sha256Canonical(withoutEvidence(after))) return false;
    const old = new Map(before.artifacts.filter((entry) => entry.class === "candidate-evidence").map((entry) => [entry.path, entry]));
    const added = [];
    for (const entry of after.artifacts.filter((artifact) => artifact.class === "candidate-evidence")) {
      const prior = old.get(entry.path);
      if (prior) {
        if (sha256Canonical(prior) !== sha256Canonical(entry)) return false;
        old.delete(entry.path);
      } else added.push(entry);
    }
    if (old.size !== 0 || added.length === 0 || changed.length !== added.length + 1) return false;
    const newPaths = new Set();
    const addedByPath = new Map();
    for (const entry of added) {
      if (!object(entry) || entry.authority !== false || entry.mutability !== "immutable"
        || entry.retention !== "retain" || !SHA256.test(entry.sha256)
        || typeof entry.path !== "string" || !entry.path.startsWith(`specs/${featureId}/evidence/`)
        || (entry.path.startsWith(`specs/${featureId}/evidence/critic/`) && ![".json", ".log"].some(suffix => entry.path.endsWith(suffix)))
        || ![".json", ".log", ".md", ".txt"].some(suffix => entry.path.endsWith(suffix)) || newPaths.has(entry.path)) return false;
      newPaths.add(entry.path);
      addedByPath.set(entry.path, entry);
      regularBlobAt(root, commit, entry.path);
      if (digest(gitBytes(root, ["show", `${commit}:${entry.path}`], "CCA-EVIDENCE-READ")) !== entry.sha256) return false;
    }
    const requiredLogs = new Set();
    const parentTree = gitBytes(root, ["rev-parse", `${parents[1]}^{tree}`], "CCA-RANGE-READ").toString("utf8").trim();
    for (const entry of added.filter(row => row.path.endsWith(".json"))) {
      const bytes = gitBytes(root, ["show", `${commit}:${entry.path}`], "CCA-EVIDENCE-READ");
      let diagnostic;
      try { diagnostic = JSON.parse(bytes.toString("utf8")); } catch { continue; }
      if (diagnostic?.schema !== "pipeline.critic-diagnostic-evidence.v1") continue;
      if (diagnostic.candidate?.commit !== parents[1] || diagnostic.candidate?.tree !== parentTree) return false;
      const required = [diagnostic.targeted?.log, diagnostic.fullVerify?.evidence].filter(Boolean);
      for (const ref of required) {
        if (!object(ref) || addedByPath.get(ref.path)?.sha256 !== ref.sha256) return false;
        requiredLogs.add(ref.path);
      }
      // C30F-G2: this classifier decides what "evidence-only" is, and `classifyEvidenceOnlyFollowers` is built on it, so its own check of a registered
      // diagnostic keeps the exact capture head: it must not admit a log made at a later head, which would let the classifier call itself.
      validateCriticDiagnostic(diagnostic, { root, candidate: {commit:parents[1],tree:parentTree}, exactCaptureHead: true,
        readArtifact: path => {
          if (!addedByPath.has(path)) throw new Error("unregistered diagnostic member");
          return gitBytes(root, ["show", `${commit}:${path}`], "CCA-EVIDENCE-READ");
        } });
    }
    if ([...addedByPath.keys()].some(path => path.endsWith(".log") && !requiredLogs.has(path))) return false;
    return changed.every((path) => path === manifestPath || newPaths.has(path));
  } catch { return false; }
}

/**
 * C30J-J5 (C12 / SM-10, the definition only): the ONE per-commit definition of "evidence-only", with the three flag sets the callers use, named.
 * A manifest registration is always evidence-only; `exports` adds the export of a consumed review and a disposition addendum, `close` the
 * feature close commit, `administration` the pass-over of an administration or documentation commit (reported as "administration").
 *   counters   course counters (classifyRegisteredEvidenceOnlyCommits without the carry option): registrations only.
 *   carry      the Critic carry-forward (the same function with admitCriticExports): exports, addendum, close and administration.
 *   followers  the Critic diagnostic's HEAD (classifyEvidenceOnlyFollowers): exports and addendum, never the close commit or an administration
 *              commit, because the diagnostic binds the spec and guardrails of the candidate.
 * This only names what each caller already decided. Every check that needs the exact HEAD (the package candidate, the Verify evidence, the
 * exact capture head of a registered diagnostic) has no profile and keeps its exact HEAD.
 */
export const EVIDENCE_ONLY_PROFILES = Object.freeze({
  counters: Object.freeze({ exports: false, close: false, administration: false }),
  carry: Object.freeze({ exports: true, close: true, administration: true }),
  followers: Object.freeze({ exports: true, close: false, administration: false }),
});

/**
 * C92-A4 / C92-B1 (TabletApp_codex P0 #2 + TabletApp_agy P1 #5): a single round commit may combine
 * registered candidate evidence in `specs/<feature>/lifecycle.json` (including `.md`/`.txt` verify or
 * browser-smoke reports and lineage files) together with bound consumed Critic exports under
 * `specs/<feature>/evidence/critic/<packet>/`. Every byte is verified against its manifest digest
 * or private consumed receipt; nothing executable, symlinked, or outside those partitions can ride along.
 */
function combinedEvidenceAndExportCommit(root, commit, manifestPath, featureId, readReceipt) {
  try {
    const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
    if (parents.length !== 2) return false;
    const fields = gitBytes(root, ["diff", "--name-status", "-z", "--no-renames", parents[1], commit, "--"], "CCA-RANGE-READ").toString("utf8").split("\0").filter(Boolean);
    if (fields.length === 0 || fields.length % 2 !== 0) return false;
    const exports = new Map();
    const evidencePaths = [];
    let sawManifest = false;
    for (let index = 0; index < fields.length; index += 2) {
      const status = fields[index];
      const path = fields[index + 1];
      if (!safe(path)) return false;
      if (path === manifestPath) {
        if (status !== "M") return false;
        sawManifest = true;
        continue;
      }
      const expMatch = /^specs\/([^/]+)\/evidence\/critic\/([a-f0-9]{32})\/([^/]+)$/u.exec(path);
      if (expMatch) {
        if (status !== "A" || expMatch[1] !== featureId || !CRITIC_EXPORT_FILES.includes(expMatch[3])) return false;
        const key = `specs/${expMatch[1]}/evidence/critic/${expMatch[2]}`;
        if (!exports.has(key)) exports.set(key, { packetId: expMatch[2], files: [] });
        exports.get(key).files.push(expMatch[3]);
        continue;
      }
      if (status === "A" && path.startsWith(`specs/${featureId}/evidence/`) && !path.startsWith(`specs/${featureId}/evidence/critic/`)
        && [".json", ".log", ".md", ".txt"].some((suffix) => path.endsWith(suffix))) {
        evidencePaths.push(path);
        continue;
      }
      return false;
    }
    if (exports.size === 0 && !sawManifest) return false;
    if (exports.size > 0 && !criticExportDirectoriesBound(root, commit, exports, readReceipt)) return false;
    if (!sawManifest) return evidencePaths.length === 0;
    const before = manifestAt(root, parents[1], manifestPath).value;
    const after = manifestAt(root, commit, manifestPath).value;
    if (before.feature?.id !== featureId || after.feature?.id !== featureId) return false;
    const withoutEvidence = (value) => ({ ...value, artifacts: value.artifacts.filter((entry) => entry.class !== "candidate-evidence") });
    if (sha256Canonical(withoutEvidence(before)) !== sha256Canonical(withoutEvidence(after))) return false;
    const old = new Map(before.artifacts.filter((entry) => entry.class === "candidate-evidence").map((entry) => [entry.path, entry]));
    const added = [];
    for (const entry of after.artifacts.filter((row) => row.class === "candidate-evidence")) {
      const prior = old.get(entry.path);
      if (prior) {
        if (sha256Canonical(prior) !== sha256Canonical(entry)) return false;
        old.delete(entry.path);
      } else added.push(entry);
    }
    if (old.size !== 0 || added.length !== evidencePaths.length) return false;
    const addedSet = new Set();
    const packetIds = [...exports.values()].map((row) => row.packetId);
    for (const entry of added) {
      if (!object(entry) || entry.authority !== false || entry.mutability !== "immutable"
        || entry.retention !== "retain" || !SHA256.test(entry.sha256)
        || !evidencePaths.includes(entry.path) || addedSet.has(entry.path)) return false;
      addedSet.add(entry.path);
      regularBlobAt(root, commit, entry.path);
      const blobBytes = gitBytes(root, ["show", `${commit}:${entry.path}`], "CCA-EVIDENCE-READ");
      if (digest(blobBytes) !== entry.sha256) return false;
      const lineageMatch = /^specs\/[^/]+\/evidence\/critic-lineage-([a-f0-9]{64})\.json$/u.exec(entry.path);
      if (lineageMatch) {
        const text = blobBytes.toString("utf8");
        if (entry.sha256 !== lineageMatch[1] || !object(JSON.parse(text))) return false;
        if (packetIds.length > 0 && !packetIds.some((packetId) => text.includes(packetId))) return false;
      }
    }
    return addedSet.size === evidencePaths.length;
  } catch { return false; }
}

// Exact-value flags (`=== true`), as before the profiles had names: a profile that is not one of these shapes decides "not evidence-only".
function evidenceOnlyKind(root, commit, manifestPath, featureId, profile, readReceipt) {
  if (evidenceOnlyCommit(root, commit, manifestPath, featureId)) return "registered";
  if (profile?.exports === true && (criticExportOnlyCommit(root, commit, [featureId], readReceipt)
    || combinedEvidenceAndExportCommit(root, commit, manifestPath, featureId, readReceipt)
    || criticAddendumOnlyCommit(root, commit) || securityTriageReceiptOnlyCommit(root, commit) || (profile.close === true && criticCloseCommit(root, commit, featureId, readReceipt)))) return "registered";
  // AC-108 / C46: with the carry profile, a commit that changes only administration and documentation paths (including the feature's bound dated spec directory) is passed over as well.
  if (profile?.exports === true && profile.administration === true && administrationDocumentationOnlyCommit(root, commit, { featureIds: featureBoundDirectoryIds(root, commit, featureId) })) return "administration";
  return null;
}

/**
 * "registered", "administration" (only under a profile that passes administration commits over) or null (a correction) for one commit; never throws.
 * The course counters, the carry-forward and the follower check of the Critic diagnostic decide through `evidenceOnlyKind`, the function this
 * export wraps (resolving the repository and refusing malformed input); it is exported so the one definition can be tested and read. `profile`
 * must be one of the named profiles above (by identity): a flag set a caller invented is not evidence-only, so no caller can widen a definition.
 */
export function classifyEvidenceOnlyCommit({ repoRoot, featureId, commit, profile, readConsumedCandidateReceiptFn = readConsumedCandidateReceipt }) {
  try {
    if (!Object.values(EVIDENCE_ONLY_PROFILES).includes(profile) || !OID.test(commit ?? "") || !FEATURE_ID.test(featureId ?? "")) return null;
    return evidenceOnlyKind(realpathSync(repoRoot), commit, `specs/${featureId}/lifecycle.json`, featureId, profile, readConsumedCandidateReceiptFn);
  } catch { return null; }
}

/**
 * C30F-G2: are all commits between a candidate and a later HEAD evidence-only, by the same per-commit rule the Critic carry-forward uses
 * (manifest registration, consumed-review export, disposition addendum)? The carry's close commit (it may change the Spec and documents under
 * specs/<feature>/ and docs/) and its administration/documentation pass-over are NOT admitted here: such a commit changes non-evidence content. `ok` is true for HEAD == candidate (no follower) and for
 * a descendant whose every commit is evidence-only; `reason` is "not-a-descendant", "not-evidence-only" (with `offending`) or "unreadable". Never throws.
 */
export function classifyEvidenceOnlyFollowers({ repoRoot, featureId, candidateCommit, headCommit, readConsumedCandidateReceiptFn = readConsumedCandidateReceipt }) {
  const result = (ok, reason, offending, commits) => Object.freeze({ ok, reason, offending, commits: Object.freeze(commits) });
  try {
    if (!OID.test(candidateCommit) || !OID.test(headCommit) || !FEATURE_ID.test(featureId ?? "")) return result(false, "unreadable", null, []);
    if (candidateCommit === headCommit) return result(true, null, null, []);
    const root = realpathSync(repoRoot);
    try { gitBytes(root, ["merge-base", "--is-ancestor", candidateCommit, headCommit], "CCA-RANGE-ANCESTRY"); } catch { return result(false, "not-a-descendant", null, []); }
    const commits = gitBytes(root, ["rev-list", "--reverse", `${candidateCommit}..${headCommit}`], "CCA-RANGE-READ").toString("utf8").trim().split("\n").filter(Boolean);
    if (commits.length === 0 || commits.length > 512 || commits.some((oid) => !OID.test(oid))) return result(false, "unreadable", null, []);
    const manifestPath = `specs/${featureId}/lifecycle.json`;
    // The walk (ancestry, bound, first offender) is this function's own: the course source of `classifyRegisteredEvidenceOnlyCommits` needs a retained
    // course whose last candidate is the base (CCA-PARENT), which a diagnostic produced for a new candidate does not have. The verdict per commit is shared.
    for (const commit of commits) if (evidenceOnlyKind(root, commit, manifestPath, featureId, EVIDENCE_ONLY_PROFILES.followers, readConsumedCandidateReceiptFn) === null) return result(false, "not-evidence-only", commit, []);
    return result(true, null, null, commits);
  } catch { return result(false, "unreadable", null, []); }
}

// The diagnostic validator is a leaf this module imports, so it cannot import this classifier back; it takes it from here.
installEvidenceOnlyFollowerClassifier(classifyEvidenceOnlyFollowers);

/**
 * Classify only exact manifest-registration commits as budget-neutral. `admitCriticExports` also admits commits that
 * only add exports of consumed Critic reviews; the Critic carry-forward passes it, course counters keep the default.
 */
export function classifyRegisteredEvidenceOnlyCommits({ repoRoot, featureId, baseCommit, candidateCommit, admitCriticExports = false,
  readConsumedCandidateReceiptFn = readConsumedCandidateReceipt }) {
  const source = deriveRegisteredCriticCourseSource({ repoRoot, featureId, baseCommit, candidateCommit });
  const root = realpathSync(repoRoot);
  const evidenceOnly = [];
  const correction = [];
  const administration = [];
  const profile = admitCriticExports === true ? EVIDENCE_ONLY_PROFILES.carry : EVIDENCE_ONLY_PROFILES.counters;
  for (const commit of source.rangeCommits) {
    const kind = evidenceOnlyKind(root, commit, source.manifestPath, featureId, profile, readConsumedCandidateReceiptFn);
    if (kind === "administration") administration.push(commit);
    (kind !== null ? evidenceOnly : correction).push(commit);
  }
  return Object.freeze({
    ...source,
    correctionCommits: Object.freeze(correction),
    evidenceOnlyCommits: Object.freeze(evidenceOnly),
    administrationDocumentationCommits: Object.freeze(administration),
  });
}

const CARRY_ADVISORY_SCHEMA = "pipeline.critic-carry-advisory.v1";

/**
 * Candidate 17 (Toolbox close): the close accepts content commits after the last Critic-reviewed candidate (the 16a re-freeze admits every
 * path outside the close artefacts), but the push gate's carry-forward does not carry them (CVL-CARRY-CONTENT-CHANGED), and a closed course
 * takes no review any more. This read-only advisory runs the SAME classification the carry-forward uses over last-reviewed..candidate and
 * names the content commits and the way out while the course is still open. Null when nothing needs saying or the course cannot be read.
 */
export function criticCarryAdvisory({ repoRoot, featureId, candidateCommit, resolveHistoryFn = resolveRegisteredCriticCourseHistory }) {
  try {
    const retained = resolveHistoryFn({ repoRoot, featureId, candidateCommit });
    if (retained.history.length === 0) return null;
    const reviewed = retained.history.at(-1).candidate.commit;
    if (!OID.test(reviewed ?? "") || reviewed === candidateCommit) return null;
    const range = classifyRegisteredEvidenceOnlyCommits({ repoRoot, featureId, baseCommit: reviewed, candidateCommit, admitCriticExports: true });
    if (range.correctionCommits.length === 0) return null;
    return Object.freeze({
      schema: CARRY_ADVISORY_SCHEMA, status: "content-after-last-review", featureId,
      reviewedCandidate: reviewed, candidate: candidateCommit,
      contentCommitCount: range.correctionCommits.length, contentCommits: Object.freeze(range.correctionCommits.slice(0, 20)),
      message: `${range.correctionCommits.length} commit(s) after the last Critic-reviewed candidate ${reviewed.slice(0, 12)} change content that no Critic has reviewed. The close accepts them, but a later push needs a Critic-bound Verify and the carry-forward does not carry content commits (CVL-CARRY-CONTENT-CHANGED). Do this BEFORE the close: register a correction-DIFF round for them (register-feature-package.mjs --help, section "Critic delta request route"). After the close this course takes no review (CCA-REGISTRATION-SHAPE, SCF-TAKEOVER-IDENTITY); the way is then a new feature of rigor 1 with a full Critic over these commits.`,
    });
  } catch { return null; }
}

/** Derive a read-only course decision from the retained source and exact range. */
export function deriveRegisteredCriticCourseDecision({ repoRoot, featureId, baseCommit, candidateCommit, requestedMode, delta }) {
  const source = classifyRegisteredEvidenceOnlyCommits({ repoRoot, featureId, baseCommit, candidateCommit });
  if (requestedMode === "delta") {
    if (!object(delta) || !Array.isArray(delta.changedPaths)
      || delta.changedPaths.some((path) => typeof path !== "string")
      || new Set(delta.changedPaths).size !== delta.changedPaths.length
      || delta.changedPaths.length !== source.changedPaths.length
      || !source.changedPaths.every((path) => delta.changedPaths.includes(path))) fail("CCA-DELTA-COVERAGE");
  }
  const decision = deriveCriticCourseAdmission({
    history: source.history,
    candidate: { base: source.baseCommit, commit: source.candidateCommit, tree: source.candidateTree },
    correctionCommitsInRange: source.history.length === 0 ? 0 : source.correctionCommits.length,
    requestedMode,
    delta,
  });
  return Object.freeze({
    source: {
      manifestPath: source.manifestPath,
      manifestSha256: source.manifestSha256,
      historySha256: source.historySha256,
      baseCommit: source.baseCommit,
      candidateCommit: source.candidateCommit,
      candidateTree: source.candidateTree,
      rangeCommits: [...source.rangeCommits],
      correctionCommits: [...source.correctionCommits],
      evidenceOnlyCommits: [...source.evidenceOnlyCommits],
      changedPaths: [...source.changedPaths],
    },
    decision,
  });
}

// The PO decision removed the round cap; this bound only protects against a corrupt file.
const MAX_COURSE_HISTORY_RECORDS = 4096;

/**
 * This is deliberately a pure derivation, not dispatch authority. The caller
 * must load `history` from immutable feature-package evidence and independently
 * enumerate the exact commit range before invoking it. In particular, a self-declared
 * round or correction count is not an input to this API.
 */
export function deriveCriticCourseAdmission(input) {
  if (!exact(input, ["history", "candidate", "correctionCommitsInRange", "requestedMode", "delta"])
    || !Array.isArray(input.history) || input.history.length > MAX_COURSE_HISTORY_RECORDS
    || !exact(input.candidate, ["base", "commit", "tree"])
    || ![input.candidate.base, input.candidate.commit, input.candidate.tree].every((oid) => typeof oid === "string" && OID.test(oid))
    || !Number.isSafeInteger(input.correctionCommitsInRange) || input.correctionCommitsInRange < 0
    || !MODES.has(input.requestedMode) || !object(input.delta)) fail("CCA-SHAPE");

  const genesis = input.history.length === 0;
  if (!genesis) {
    const validation = validateCriticReviewHistory(input.history);
    if (!validation.ok) fail("CCA-HISTORY");
  }
  const parent = genesis ? null : input.history.at(-1);
  if (parent !== null && (parent.course.status !== "admitted"
    || parent.verdict.status === "pending" || parent.candidate.commit !== input.candidate.base)) {
    fail("CCA-PARENT");
  }
  if (genesis) {
    if (input.requestedMode !== "full" || input.correctionCommitsInRange !== 0
      || Object.keys(input.delta).length !== 0) fail("CCA-GENESIS");
  } else if (input.correctionCommitsInRange < 1) {
    fail("CCA-CORRECTION-RANGE");
  }
  if (input.requestedMode === "delta" ? !exactOptionalTrust(input.delta, DELTA_KEYS)
    : Object.keys(input.delta).length !== 0) fail("CCA-DELTA-SHAPE");

  const round = genesis ? 1 : parent.course.reviewRound + 1;
  const correctionCommits = genesis ? 0
    : parent.course.correctionCommitCount + input.correctionCommitsInRange;
  const attempt = {
    round,
    correctionCommits,
    requestedMode: input.requestedMode,
    ...(genesis ? {} : {
      base: input.candidate.base,
      head: input.candidate.commit,
      tree: input.candidate.tree,
      ...structuredClone(input.delta),
    }),
  };
  const admission = admitReviewAttempt(attempt);
  // An ordinary/delta refusal is a valid non-authorizing decision, not malformed input.
  if (typeof admission.ok !== "boolean") fail("CCA-ATTEMPT");
  return Object.freeze({
    schema: "pipeline.critic-course-admission.v1",
    parentReviewId: parent?.reviewId ?? null,
    parentRecordSha256: parent?.recordSha256 ?? null,
    candidate: { ...input.candidate },
    attempt,
    admission,
  });
}

// V2 runtime readback. Builders prepare non-authority bytes; no writer, packet
// claim, key lookup or serialized projection can grant course admission.
const V2_REQUEST_KEYS=['repoRoot','featureId','baseCommit','candidateCommit','registrationCommit','requestedMode','acceptedReference','criterionLocator','deltaRequestPath'];

const V2_DELTA_KEYS=['schema','featureId','manifestPath','courseKey','acceptedEnvelopeSha256','genesisRecordSha256','historySha256','parent','candidate','changedPaths','changedBehaviorClaims','pathInvariantMap','pathInvariantMapSha256','coordinatorImpactConfirmed','trustBoundaryChanged','impactAmbiguous','deterministicEvidence'];

const equal=(a,b)=>canonicalJson(a)===canonicalJson(b);

const ok=value=>({ok:true,value});

const refused=(error)=>({ok:false,status:error?.status??'refused',code:error?.code??'CCA-RUNTIME-READBACK',...(error?.detail!==undefined?{detail:error.detail}:{})});

function unavailable(code){const error=new CriticCourseAdmissionError(code);error.status='unavailable';throw error;}

function acceptedRead(root,featureId,reference){
 if(reference===null)return null;
 if(!exact(reference,['schema','path','sha256'])||reference.schema!=='pipeline.accepted-delivery-contract-reference.v1'||!SHA256.test(reference.sha256??''))fail('CCA-ACCEPTANCE-REFERENCE');
 const value=readAcceptedDeliveryContract({dir:root,envelopePath:reference.path});
 if(!value.ok){if(value.code?.includes('UNAVAILABLE'))unavailable(value.code);fail(value.code??'CCA-ACCEPTANCE');}
 if(value.featureId!==featureId || value.envelopeSha256!==reference.sha256)fail('CCA-ACCEPTANCE-BINDING');return value;
}

function aliasRead(root,commit,featureId,successorOf=null){
 const current=manifestAt(root,commit,`specs/${featureId}/lifecycle.json`);
 const isAlias=current.value.supersedes!==null&&current.value.supersedes!==undefined;
 // C30F-G4B: an explicit predecessor input never replaces what the manifest declares: the two must name the same feature.
 if(successorOf!==null&&isAlias&&current.value.supersedes!==successorOf)fail('CCA-SUCCESSOR-OF');
 const original=isAlias?current.value.supersedes:featureId;if(!FEATURE_ID.test(original)||(isAlias&&original===featureId))fail('CCA-ALIAS-RELATION');
 const candidates=[];
 for(const e of current.value.artifacts.filter(e=>goodEvidence(e))){
  const r=registeredArtifact(root,commit,featureId,e.path);let descriptor;try{descriptor=JSON.parse(r.blob.bytes);}catch{continue;}
  if(descriptor?.schema!=='pipeline.critic-course-alias.v1')continue;
  if(!exact(descriptor,['schema','originalFeatureId','aliasFeatureId','relation','parentManifestPath','parentManifestSha256','aliasManifestPath','aliasManifestSha256','courseKey','genesisCandidate','genesisRecordSha256','acceptedEnvelopeSha256'])||descriptor.originalFeatureId!==original||!FEATURE_ID.test(descriptor.aliasFeatureId??'')||descriptor.aliasFeatureId===original||(isAlias&&descriptor.aliasFeatureId!==featureId)||!['rename','split'].includes(descriptor.relation))fail('CCA-ALIAS-BINDING');
  const aliasId=descriptor.aliasFeatureId,otherId=isAlias?original:aliasId;
  const otherPath=`specs/${otherId}/evidence/critic-course-alias-${r.blob.sha256}.json`;
  const other=registeredArtifact(root,commit,otherId,otherPath);if(!other.blob.bytes.equals(r.blob.bytes))fail('CCA-ALIAS-COUNTERPART');
  const aliasManifest=manifestAt(root,commit,`specs/${aliasId}/lifecycle.json`).value,originalManifest=manifestAt(root,commit,`specs/${original}/lifecycle.json`).value;
  if(aliasManifest.feature?.id!==aliasId||aliasManifest.supersedes!==original||!equal(aliasManifest.candidate,originalManifest.candidate))fail('CCA-ALIAS-RELATION');
  if(descriptor.parentManifestPath!==`specs/${original}/lifecycle.json`||descriptor.aliasManifestPath!==`specs/${aliasId}/lifecycle.json`)fail('CCA-ALIAS-PATH');
  for(const [path,expected] of [[descriptor.parentManifestPath,descriptor.parentManifestSha256],[descriptor.aliasManifestPath,descriptor.aliasManifestSha256]]){
   const snapshots=gitBytes(root,['rev-list',commit,'--',path],'CCA-ALIAS-SNAPSHOT').toString('utf8').trim().split('\n').filter(Boolean);if(snapshots.length>512||!snapshots.some(oid=>manifestAt(root,oid,path).sha256===expected))fail('CCA-ALIAS-SNAPSHOT');}
  if(e.path!==`specs/${featureId}/evidence/critic-course-alias-${r.blob.sha256}.json`)fail('CCA-ALIAS-PATH');
  candidates.push({registration:r.registration,descriptor});
 }
 // C30F-G4: `supersedes` without any registered alias descriptor, naming a feature the State records as discarded, is the successor of a discarded feature, not a rename or split.
 // C30F-G4B: the explicit input names the predecessor of a registered successor whose manifest holds supersedes:null (no writer sets it). It must name a feature the State
 // records as discarded and cannot turn a rename or split (a registered alias descriptor) into a successor.
 if(successorOf!==null){if(successorOf===featureId||candidates.length>0||!recordedDiscarded(root,successorOf))fail('CCA-SUCCESSOR-OF');return {original:featureId,aliases:[],successorOf,explicit:true};}
 if(isAlias&&candidates.length===0&&recordedDiscarded(root,original))return {original:featureId,aliases:[],successorOf:original};
 if((isAlias&&candidates.length!==1)||new Set(candidates.map(row=>row.descriptor.aliasFeatureId)).size!==candidates.length)unavailable('CCA-ALIAS-MAPPING-UNAVAILABLE');return {original,aliases:candidates};
}

// The State's own record of a discarded feature, read through the project authority resolver (neutral tier first, legacy compatibility), never from a path of this module's choosing.
function discardedFeatureIds(root){
 try{
  const paths=resolveProjectAuthorityPaths({rootDir:root});if(paths.status!=='ready'||typeof paths.state!=='string')return [];
  const raw=projectAuthorityBytes(root,paths.state);if(raw===null)return [];
  return discardedFeatureIdsOfState(JSON.parse(raw.toString('utf8')));
 }catch{return [];}}

// The notion of "recorded as discarded", read from an already parsed State: shared by the course admission above and the registration writer of `supersedes` (C30I-S3).
export function discardedFeatureIdsOfState(state){
 return Array.isArray(state?.discardedFeatures)?[...new Set(state.discardedFeatures.filter(e=>object(e)&&typeof e.id==='string'&&FEATURE_ID.test(e.id)&&typeof e.discardedBy==='string'&&e.discardedBy.length>0&&typeof e.reason==='string'&&e.reason.length>0).map(e=>e.id))]:[];
}

function recordedDiscarded(root,featureId){return discardedFeatureIds(root).includes(featureId);}

/** True when the feature manifest at the commit declares a predecessor feature (read-only; only decides which repair sentence a CCA-MANIFEST-READ refusal prints). */
export function criticCourseDeclaresPredecessor({repoRoot,featureId,commit}){
 try{if(!FEATURE_ID.test(featureId??'')||!OID.test(commit??''))return false;const m=manifestAt(realpathSync(repoRoot),commit,`specs/${featureId}/lifecycle.json`).value;return typeof m.supersedes==='string'&&FEATURE_ID.test(m.supersedes);}catch{return false;}}

// C30F-G4: the sanctioned first review of the successor of a discarded feature starts BEFORE the manifest exists. The base must be a strict ancestor of the commit that
// first added the manifest (the last `--diff-filter=A` commit) and that commit an ancestor of the candidate, so base..candidate is the whole inherited range. Every unmet
// condition keeps the plain refusal CCA-MANIFEST-READ.
function successorGenesis(root,predecessor,base,candidate,manifestPath,explicit=false){
 const added=gitBytes(root,['log','--diff-filter=A','--format=%H',candidate,'--',manifestPath],'CCA-MANIFEST-READ').toString('utf8').trim().split('\n').filter(Boolean);
 const introducingCommit=added.at(-1);
 if(!introducingCommit||added.length>512||!OID.test(introducingCommit)||introducingCommit===base)fail('CCA-MANIFEST-READ');
 gitBytes(root,['merge-base','--is-ancestor',base,introducingCommit],'CCA-MANIFEST-READ');
 gitBytes(root,['merge-base','--is-ancestor',introducingCommit,candidate],'CCA-MANIFEST-READ');
 // The candidate's manifest declares the same predecessor; with the explicit input (C30F-G4B) it may declare none (supersedes:null), never another one.
 const declared=manifestAt(root,candidate,manifestPath).value.supersedes;
 if(declared!==predecessor&&!(explicit&&(declared===null||declared===undefined)))fail('CCA-MANIFEST-READ');
 return {predecessorFeatureId:predecessor,introducingCommit,manifestSha256:manifestAt(root,introducingCommit,manifestPath).sha256};
}

function preManifestDesignGenesis(root,featureId,base,candidate,manifestPath){
 try{gitBytes(root,['cat-file','-e',`${base}:specs/${featureId}`],'CCA-MANIFEST-READ');}catch{return null;}
 const added=gitBytes(root,['log','--diff-filter=A','--format=%H',candidate,'--',manifestPath],'CCA-MANIFEST-READ').toString('utf8').trim().split('\n').filter(Boolean);
 const intro=added.at(-1);
 if(!intro||added.length>512||!OID.test(intro)||intro===base)return null;
 try{gitBytes(root,['merge-base','--is-ancestor',base,intro],'CCA-MANIFEST-READ');gitBytes(root,['merge-base','--is-ancestor',intro,candidate],'CCA-MANIFEST-READ');}catch{return null;}
 return {introducingCommit:intro,manifestSha256:manifestAt(root,intro,manifestPath).sha256};
}

// C30F-G4B: a later round carries neither the input nor a manifest relation, and the retained record stores only the course KEY. Recompute the key for each feature the State
// records as discarded (a small finite set) and accept exactly the one that reproduces the retained key; more than one is refused, none leaves the ordinary derivation (whose
// key check then refuses a mismatch as CCA-GENESIS-BINDING).
function recoverSuccessor(root,base,candidate,manifestPath,binding,keySubject){
 const matches=[];
 for(const id of discardedFeatureIds(root)){
  let found;try{found=successorGenesis(root,id,base,candidate,manifestPath,true);}catch{continue;}
  if(found.manifestSha256!==binding.originalManifestSha256)continue;
  if(sha256Canonical({...keySubject,originalManifestSha256:found.manifestSha256,successor:{predecessorFeatureId:id,introducingCommit:found.introducingCommit}})===binding.courseKey)matches.push(found);
 }
 if(matches.length>1)fail('CCA-GENESIS-BINDING');
 return matches[0]??null;
}

// C30F-G4B: `successorOf` (the predecessor feature id) is an OPTIONAL key of the course request: absent for every ordinary course, a safe feature id when present.
const withSuccessorOf=(keys,input)=>object(input)&&Object.hasOwn(input,'successorOf')?[...keys,'successorOf']:keys;

const successorOfShape=(input)=>!Object.hasOwn(input,'successorOf')||(typeof input.successorOf==='string'&&FEATURE_ID.test(input.successorOf));

function manifestReadable(root,commit,path){try{manifestAt(root,commit,path);return true;}catch(error){if(error?.code==='CCA-MANIFEST-READ')return false;throw error;}}

function repository(root){const repo=discoverRepository(root);return {repoRoot:realpathSync(root),gitCommonDir:repo.commonDir,controlRoot:join(repo.commonDir,'agent-pipeline','critic-packets'),repositoryFingerprint:derivePoGateRepositoryFingerprint({gitCommonDir:repo.commonDir,primaryRoot:repo.primaryRoot})};}

export function resolveRegisteredCriticCourseIdentity(input){try{
 if(!exact(input,withSuccessorOf(['repoRoot','featureId','baseCommit','candidateCommit','registrationCommit','acceptedReference'],input))||!FEATURE_ID.test(input.featureId??'')||![input.baseCommit,input.candidateCommit,input.registrationCommit].every(v=>OID.test(v??''))||!successorOfShape(input))fail('CCA-IDENTITY-SHAPE');
 const repo=repository(input.repoRoot),root=repo.repoRoot,alias=aliasRead(root,input.registrationCommit,input.featureId,input.successorOf??null);
 const retained=retainedV2(root,alias.original,input.registrationCommit),combined=new Map(retained.rows.map(row=>[row.record.reviewId,row]));
 for(const aliasRow of alias.aliases){for(const row of retainedV2(root,aliasRow.descriptor.aliasFeatureId,input.registrationCommit).rows){const prior=combined.get(row.record.reviewId);if(prior && !equal(prior.record,row.record))fail('CCA-ALIAS-HISTORY-CONFLICT');if(!prior)combined.set(row.record.reviewId,row);}}
 const history=[];let previous=null;while(combined.size){const next=[...combined.values()].filter(row=>row.record.parentReviewId===previous);if(next.length!==1)fail('CCA-ALIAS-HISTORY-FORK');history.push(next[0]);combined.delete(next[0].record.reviewId);previous=next[0].record.reviewId;}
 if(history.length&&!validateCriticReviewHistory(history.map(row=>row.record)).ok)fail('CCA-ALIAS-HISTORY');
 const accepted=acceptedRead(root,alias.original,input.acceptedReference);
 const first=history[0]?.record, binding=first?.courseBinding;
 const genesisCandidate=first?{base:first.diff.base,commit:first.candidate.commit,tree:first.candidate.tree}:{base:input.baseCommit,commit:input.candidateCommit,tree:gitBytes(root,['rev-parse',`${input.candidateCommit}^{tree}`],'CCA-RANGE-TREE').toString('utf8').trim()};
 const manifestPath=`specs/${alias.original}/lifecycle.json`;
 // C30F-G4: a successor of a discarded feature whose genesis base predates its manifest takes the manifest as first added in the place of the missing manifest at the base,
 // and binds that introducing commit and the predecessor into the course key, on every round (the binding of a later round is checked against this recomputation).
 // Probed only when a predecessor is supplied or a course is retained: every other course reads the base manifest exactly as before.
 const successor=!(alias.successorOf||binding)||manifestReadable(root,genesisCandidate.base,manifestPath)?null:alias.successorOf?successorGenesis(root,alias.successorOf,genesisCandidate.base,input.candidateCommit,manifestPath,alias.explicit===true)
  :binding?recoverSuccessor(root,genesisCandidate.base,input.candidateCommit,manifestPath,binding,{repositoryFingerprint:repo.repositoryFingerprint,originalFeatureId:alias.original,manifestPath,genesisCandidate}):null;
 const preManifest=successor||manifestReadable(root,genesisCandidate.base,manifestPath)?null:preManifestDesignGenesis(root,alias.original,genesisCandidate.base,input.candidateCommit,manifestPath);
 if(successor&&binding&&binding.originalManifestSha256!==successor.manifestSha256)fail('CCA-GENESIS-BINDING');
 if(preManifest&&binding&&binding.originalManifestSha256!==preManifest.manifestSha256)fail('CCA-GENESIS-BINDING');
 const originalManifestSha256=binding?.originalManifestSha256??successor?.manifestSha256??preManifest?.manifestSha256??manifestAt(root,genesisCandidate.base,manifestPath).sha256;
 const successorSubject=successor?{successor:{predecessorFeatureId:successor.predecessorFeatureId,introducingCommit:successor.introducingCommit}}:{};
 const keySubject={repositoryFingerprint:repo.repositoryFingerprint,originalFeatureId:alias.original,manifestPath,originalManifestSha256,genesisCandidate,...successorSubject};
 const courseIdentity={courseKey:sha256Canonical(keySubject),repositoryFingerprint:repo.repositoryFingerprint,originalFeatureId:alias.original,manifestPath,originalManifestSha256,genesisCandidate,...successorSubject,submissionSha256:binding?.submissionSha256??accepted?.submissionSha256??null,envelopeSha256:binding?.envelopeSha256??accepted?.envelopeSha256??null,genesisRecordSha256:first?.recordSha256??null};
 for(const row of history){const b=row.record.courseBinding;if(b && (b.courseKey!==courseIdentity.courseKey||b.originalFeatureId!==alias.original||!equal(b.genesisCandidate,genesisCandidate)||b.originalManifestSha256!==originalManifestSha256||b.submissionSha256!==courseIdentity.submissionSha256||b.envelopeSha256!==courseIdentity.envelopeSha256))fail('CCA-GENESIS-BINDING');}
 if(accepted && (courseIdentity.envelopeSha256!==accepted.envelopeSha256||courseIdentity.submissionSha256!==accepted.submissionSha256))fail('CCA-ACCEPTANCE-BINDING');
 for(const row of alias.aliases){const d=row.descriptor;if(d.courseKey!==courseIdentity.courseKey||!equal(d.genesisCandidate,genesisCandidate)||d.genesisRecordSha256!==courseIdentity.genesisRecordSha256||d.acceptedEnvelopeSha256!==courseIdentity.envelopeSha256)fail('CCA-ALIAS-GENESIS');}
 return ok({resolvedRepository:{repoRoot:root,gitCommonDir:repo.gitCommonDir,controlRoot:repo.controlRoot,registrationCommit:input.registrationCommit},courseIdentity,registeredHistory:history,aliases:alias.aliases});
 }catch(error){return refused(error);}}

function exactSet(a,b){return Array.isArray(a)&&a.every(safe)&&new Set(a).size===a.length&&a.length===b.length&&b.every(p=>a.includes(p));}

function range(root,base,head){gitBytes(root,['merge-base','--is-ancestor',base,head],'CCA-RANGE-ANCESTRY');const commits=gitBytes(root,['rev-list','--reverse',`${base}..${head}`],'CCA-RANGE-READ').toString('utf8').trim().split('\n').filter(Boolean);if(commits.length>512)fail('CCA-RANGE-BOUND');return commits;}

function evidenceCommitV2(root,commit,featureId){
 const parents=gitBytes(root,['rev-list','--parents','-n','1',commit],'CCA-RANGE-READ').toString('utf8').trim().split(/\s+/u);if(parents.length!==2)return false;
 const changed=gitBytes(root,['diff','--name-only','-z',parents[1],commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
 const manifestPath=`specs/${featureId}/lifecycle.json`;if(!changed.includes(manifestPath))return false;
 try{const before=manifestAt(root,parents[1],manifestPath).value,after=manifestAt(root,commit,manifestPath).value;
 const core=m=>({...m,artifacts:m.artifacts.filter(e=>e.class!=='candidate-evidence')});if(!equal(core(before),core(after)))return false;
 const old=new Map(before.artifacts.map(e=>[e.path,e])),added=[];
 for(const e of after.artifacts){const previous=old.get(e.path);if(previous){if(!equal(previous,e))return false;old.delete(e.path);}else{if(!goodEvidence(e))return false;const blob=observedBlob(root,commit,e.path);if(blob.sha256!==e.sha256)return false;added.push(e.path);}}
 return old.size===0&&added.length>0&&exactSet(changed,[manifestPath,...added]);
 }catch{return false;}}

function resultBootstrapCommit(root, commit, featureId) {
  const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
  if (parents.length !== 2) return false;
  const changed = gitBytes(root, ["diff", "--name-only", "-z", parents[1], commit, "--"], "CCA-RANGE-READ").toString("utf8").split("\0").filter(Boolean);
  const manifestPath = `specs/${featureId}/lifecycle.json`;
  const boundResultPaths = new Set(featureBoundDirectoryIds(root, commit, featureId).map((dir) => `specs/${dir}/result.md`));
  const matchedResultPath = changed.find((p) => boundResultPaths.has(p));
  if (!changed.includes(manifestPath) || !matchedResultPath) return false;
  try {
    const before = manifestAt(root, parents[1], manifestPath).value;
    const after = manifestAt(root, commit, manifestPath).value;
    if (before.feature?.id !== featureId || after.feature?.id !== featureId) return false;
    const beforeAuth = before.artifacts.filter((e) => e.authority === true);
    const afterAuth = after.artifacts.filter((e) => e.authority === true);
    if (!equal(beforeAuth, afterAuth)) return false;
    for (const prev of before.artifacts) {
      if (!after.artifacts.some((next) => equal(prev, next))) return false;
    }
    for (const next of after.artifacts) {
      if (before.artifacts.some((prev) => prev.path === next.path)) continue;
      if (!boundResultPaths.has(next.path) && !goodEvidence(next)) return false;
      if (observedBlob(root, commit, next.path).sha256 !== next.sha256) return false;
    }
    return changed.every((p) => p === manifestPath || boundResultPaths.has(p)
      || after.artifacts.some((e) => e.path === p && goodEvidence(e))
      || /^project\/pipeline-state\.json$|^docs\/state\.md$/u.test(p));
  } catch { return false; }
}

function transport(root,from,to,original,aliases){
 const aliasIds=aliases.map(a=>a.descriptor.aliasFeatureId),ids=[original,...aliasIds];
 for(const commit of range(root,from,to)){
  const adminIds=[...new Set(ids.flatMap(id=>featureBoundDirectoryIds(root,commit,id)))];
  if(ids.some(id=>evidenceCommitV2(root,commit,id)||resultBootstrapCommit(root,commit,id))||criticExportOnlyCommit(root,commit,ids)||administrationDocumentationOnlyCommit(root,commit,{featureIds:adminIds}))continue;
  const parents=gitBytes(root,['rev-list','--parents','-n','1',commit],'CCA-RANGE-READ').toString('utf8').trim().split(/\s+/u);if(parents.length!==2)fail('CCA-TRANSPORT');
  const changed=gitBytes(root,['diff','--name-only','-z',parents[1],commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
  const allowed=new Set();
  for(const id of aliasIds){const path=`specs/${id}/lifecycle.json`;const m=manifestAt(root,commit,path).value;if(m.supersedes!==original)fail('CCA-ALIAS-RELATION');allowed.add(path);for(const e of m.artifacts){if(e.authority===true){const source=e.path.replace(`specs/${id}/`,`specs/${original}/`);const a=observedBlob(root,commit,e.path),b=observedBlob(root,commit,source);if(a.sha256!==b.sha256)fail('CCA-ALIAS-SOURCE');allowed.add(e.path);}else if(goodEvidence(e)){const a=observedBlob(root,commit,e.path);if(a.sha256!==e.sha256)fail('CCA-ALIAS-EVIDENCE');allowed.add(e.path);}}}
  // A counterpart append may change both canonical manifests in one commit.
  if(changed.includes(`specs/${original}/lifecycle.json`)){
   const before=manifestAt(root,parents[1],`specs/${original}/lifecycle.json`).value,after=manifestAt(root,commit,`specs/${original}/lifecycle.json`).value;
   const core=m=>({...m,artifacts:m.artifacts.filter(e=>e.class!=='candidate-evidence')});if(!equal(core(before),core(after)))fail('CCA-TRANSPORT');
   for(const e of before.artifacts){if(!after.artifacts.some(n=>equal(n,e)))fail('CCA-TRANSPORT');}
   allowed.add(`specs/${original}/lifecycle.json`);for(const e of after.artifacts){if(!before.artifacts.some(n=>n.path===e.path)){if(!goodEvidence(e))fail('CCA-TRANSPORT');if(observedBlob(root,commit,e.path).sha256!==e.sha256)fail('CCA-TRANSPORT');allowed.add(e.path);}}
  }
  if(!changed.length||!changed.every(p=>allowed.has(p)))fail('CCA-TRANSPORT-SOURCE-DRIFT');
 }
}

function consumedHistory(resolved){return resolved.registeredHistory.map(row=>{
 const r=row.record,result=readConsumedCriticCourseResult({resolvedRepository:resolved.resolvedRepository,packetId:r.request.packetId,expectedCandidate:r.candidate,expectedRange:{base:r.diff.base,commit:r.candidate.commit,diffSha256:r.diff.sha256},expectedRecord:{path:row.registration.path,sha256:row.registration.sha256,recordSha256:r.recordSha256,reviewId:r.reviewId,courseKey:r.courseBinding?.courseKey??null}});
 if(!result.ok){if(result.status==='unavailable')unavailable(result.code);fail(result.code);}return {...row,consumed:result.value};});}

function runtimeSource(input,resolved){const root=resolved.resolvedRepository.repoRoot,id=resolved.courseIdentity.originalFeatureId;
 transport(root,input.candidateCommit,input.registrationCommit,id,resolved.aliases);
 const history=resolved.registeredHistory,parent=history.at(-1)?.record;
 const tree=gitBytes(root,['rev-parse',`${input.candidateCommit}^{tree}`],'CCA-RANGE-TREE').toString('utf8').trim();
 const commits=range(root,input.baseCommit,input.candidateCommit),changed=gitBytes(root,['diff','--name-only','-z',input.baseCommit,input.candidateCommit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
 if(parent && parent.candidate.commit!==input.baseCommit){if(parent.candidate.commit!==input.candidateCommit)fail('CCA-PARENT');}
 const correction=[],evidence=[];for(const oid of commits)(evidenceCommitV2(root,oid,id)?evidence:correction).push(oid);
 return {manifestSha256:manifestAt(root,input.registrationCommit,`specs/${id}/lifecycle.json`).sha256,historySha256:sha256Canonical(history.map(r=>r.record)),candidate:{base:input.baseCommit,commit:input.candidateCommit,tree},rangeCommits:commits,correctionCommits:correction,evidenceOnlyCommits:evidence,changedPaths:changed};}

function deterministic(root,commit,featureId,candidate,paths=null){const m=manifestAt(root,commit,`specs/${featureId}/lifecycle.json`).value,entries=[],carry=[];
 for(const artifact of m.artifacts.filter(goodEvidence)){if(paths && !paths.includes(artifact.path))continue;const r=registeredArtifact(root,commit,featureId,artifact.path);let value;try{value=JSON.parse(r.blob.bytes);}catch{continue;}
  if(value?.schema!=='pipeline.critic-diagnostic-evidence.v1')continue;
  let bound={commit:candidate.commit,tree:candidate.tree};
  if(!equal(value.candidate,bound)){
   // D51: evidence bound to an ancestor commit is carried only across a registered evidence-only range.
   const proof=object(value.candidate)?carryProof(root,commit,featureId,value.candidate.commit,value.candidate.tree,candidate):null;
   if(!proof)continue;
   bound={commit:value.candidate.commit,tree:value.candidate.tree};carry.push({path:artifact.path,proofSha256:sha256Canonical(proof)});}
  const observation=validateCriticDiagnostic(value,{root,candidate:bound,readArtifact:path=>{const read=registeredArtifact(root,commit,featureId,path);return read.blob.bytes;}});
  if(observation.targeted.status!=='passed')fail('CCA-DETERMINISTIC-FAILED',{path:artifact.path,logPath:typeof value?.targeted?.log?.path==='string'?value.targeted.log.path:null,targetedStatus:String(observation.targeted.status??'failed')});entries.push({path:artifact.path,sha256:artifact.sha256});}
 entries.sort((a,b)=>a.path.localeCompare(b.path));carry.sort((a,b)=>a.path.localeCompare(b.path));if(!entries.length)unavailable('CCA-DETERMINISTIC-UNAVAILABLE');if(paths && (!exactSet(paths,entries.map(e=>e.path))))fail('CCA-DETERMINISTIC-SELECTION');return {entries,carry,sha256:sha256Canonical(carry.length?{entries,carry}:entries),candidate:{commit:candidate.commit,tree:candidate.tree}};}

// D51: A..B must be a bounded linear range of registered evidence-only commits; the non-evidence tree is then identical by construction and re-checked by path.
function carryProof(root,commit,featureId,from,fromTree,to){
 try{
  if(typeof from!=='string'||!OID.test(from)||typeof fromTree!=='string'||from===to.commit)return null;
  if(gitBytes(root,['rev-parse',`${from}^{tree}`],'CCA-RANGE-TREE').toString('utf8').trim()!==fromTree)return null;
  const commits=range(root,from,to.commit);
  if(!commits.length||!commits.every(oid=>evidenceCommitV2(root,oid,featureId)))return null;
  const manifestPath=`specs/${featureId}/lifecycle.json`,registered=new Set(manifestAt(root,commit,manifestPath).value.artifacts.filter(goodEvidence).map(e=>e.path));
  const changed=gitBytes(root,['diff','--name-only','-z',from,to.commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
  if(!changed.every(p=>p===manifestPath||registered.has(p)))return null;
  return {schema:'pipeline.critic-diagnostic-evidence-carry.v1',from,fromTree,to:to.commit,toTree:to.tree,rangeCommits:commits};
 }catch{return null;}}

/**
 * C31-M11 (L10a part 1; AC-112 is the closest accepted criterion): which changed paths of a delta range are registered pipeline evidence, derived from the ONE per-commit
 * definition of "evidence-only" (`classifyEvidenceOnlyCommit` with the `followers` profile: manifest registrations, exports of consumed reviews, disposition addenda;
 * plus `evidenceCommitV2`, the registration rule the course counters already use). A path is evidence only if EVERY commit of base..candidate that touches it is evidence-only,
 * so a source file, a lookalike file name the classifier does not list, or a manifest whose core a correction commit also changed is behaviour and keeps today's strict rule.
 * Any doubt (a merge, an unreadable range or feature) exempts nothing. Nothing is stored: `changedPaths` stays the full list the Critic sees; only the invariant key requirement goes.
 */
const RED_EVIDENCE_PATH=/^evidence\/[A-Za-z0-9._-]+-red-evidence\.txt$/u;
const FEATURE_BROWSER_EVIDENCE_PATH=/^specs\/([^/]+)\/evidence\/browser-(?:verifier|smoke|verification)[A-Za-z0-9._-]*\.(?:md|json)$/u;
const SPEC_ADDENDUM_APPROVAL_PATH=/^specs\/([^/]+)\/evidence\/spec-addendum-approval-([a-f0-9]{64})\.json$/u;
function specAddendumApprovalCommit(root,commit,featureId){
 try{
  const parents=gitBytes(root,['rev-list','--parents','-n','1',commit],'CCA-RANGE-READ').toString('utf8').trim().split(/\s+/u);if(parents.length!==2)return false;
  const changed=gitBytes(root,['diff','--name-only','-z',parents[1],commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
  const manifestPath=`specs/${featureId}/lifecycle.json`;
  const approvalPaths=changed.filter(p=>{const m=SPEC_ADDENDUM_APPROVAL_PATH.exec(p);return m!==null&&m[1]===featureId;});
  if(!changed.includes(manifestPath)||approvalPaths.length===0||changed.length!==approvalPaths.length+1)return false;
  const before=manifestAt(root,parents[1],manifestPath).value,after=manifestAt(root,commit,manifestPath).value;
  if(before.feature?.id!==featureId||after.feature?.id!==featureId||sha256Canonical({...before,artifacts:[]})!==sha256Canonical({...after,artifacts:[]}))return false;
  const old=new Map(before.artifacts.map(e=>[e.path,e])),addedDesign=[],addedEvidence=new Map();
  for(const e of after.artifacts){
   const prev=old.get(e.path);if(prev){if(!equal(prev,e))return false;old.delete(e.path);continue;}
   if(e.class==='candidate-evidence'){if(!goodEvidence(e)||!approvalPaths.includes(e.path))return false;addedEvidence.set(e.path,e);}
   else if(e.class==='design'){if(e.authority!==false||e.mutability!=='immutable'||e.retention!=='retain'||!isSpecAddendumPath(e.path)||!e.path.startsWith(`specs/${featureId}/`)||!SHA256.test(e.sha256??''))return false;addedDesign.push(e);}
   else return false;
  }
  if(old.size!==0||addedEvidence.size!==approvalPaths.length)return false;
  const boundAddenda=new Map();
  for(const [p,e] of addedEvidence){
   const blob=observedBlob(root,commit,p),doc=JSON.parse(blob.bytes.toString('utf8'));
   if(blob.sha256!==e.sha256||doc?.schema!=='pipeline.spec-addendum-approval.v1'||doc?.subject?.featureId!==featureId||typeof doc?.subject?.addendumPath!=='string'||!SHA256.test(doc?.subject?.addendumSha256??''))return false;
   boundAddenda.set(doc.subject.addendumPath,doc.subject.addendumSha256);
  }
  return addedDesign.every(e=>boundAddenda.get(e.path)===e.sha256);
 }catch{return false;}}
export function splitCriticDeltaChangedPaths({repoRoot,featureId,baseCommit,candidateCommit,changedPaths}){
 const strict={behaviourPaths:Array.isArray(changedPaths)?[...changedPaths]:[],evidencePaths:[]};
 try{
  if(!Array.isArray(changedPaths)||!changedPaths.every(safe)||![baseCommit,candidateCommit].every(v=>OID.test(v??''))||!FEATURE_ID.test(featureId??''))return strict;
  const root=realpathSync(repoRoot),evidence=new Set(),behaviour=new Set();
  for(const commit of range(root,baseCommit,candidateCommit)){
   const parents=gitBytes(root,['rev-list','--parents','-n','1',commit],'CCA-RANGE-READ').toString('utf8').trim().split(/\s+/u);if(parents.length!==2)return strict;
   const fields=gitBytes(root,['diff','--raw','-z','--no-renames',parents[1],commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
   if(fields.length%2!==0)return strict;
   const entries=[];
   for(let i=0;i<fields.length;i+=2){
    const meta=/^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/u.exec(fields[i]);if(!meta)return strict;
    entries.push({oldMode:meta[1],newMode:meta[2],status:meta[3],path:fields[i+1]});
   }
   const names=entries.map(e=>e.path);
   // The course's registration rule accepts any registered path; for the key exemption it is confined to the manifest and the feature's own evidence directory.
   const own=name=>name===`specs/${featureId}/lifecycle.json`||name.startsWith(`specs/${featureId}/evidence/`);
   const only=classifyEvidenceOnlyCommit({repoRoot:root,featureId,commit,profile:EVIDENCE_ONLY_PROFILES.followers})!==null||(names.every(own)&&(()=>{try{return evidenceCommitV2(root,commit,featureId)||specAddendumApprovalCommit(root,commit,featureId);}catch{return false;}})());
   const isRegular100644=e=>e.status==='D'?e.oldMode==='100644':(e.status==='A'||e.status==='M')&&e.newMode==='100644'&&(e.status!=='M'||e.oldMode==='100644');
   const regularEvidence=e=>{if(!isRegular100644(e))return false;if(RED_EVIDENCE_PATH.test(e.path))return true;const m=FEATURE_BROWSER_EVIDENCE_PATH.exec(e.path);return m!==null&&m[1]===featureId;};
   for(const entry of entries)((only||regularEvidence(entry))?evidence:behaviour).add(entry.path);
  }
  const evidencePaths=changedPaths.filter(path=>evidence.has(path)&&!behaviour.has(path));
  return {behaviourPaths:changedPaths.filter(path=>!evidencePaths.includes(path)),evidencePaths};
 }catch{return strict;}}

// A delta map must key every behaviour path and nothing that is not a changed path; an evidence path may be keyed (the registration verb still writes such maps) but need not be.
function mapCovers(keys,behaviourPaths,changedPaths){return Array.isArray(keys)&&keys.every(safe)&&keys.every(key=>changedPaths.includes(key))&&behaviourPaths.every(path=>keys.includes(path));}

function parentProjection(row){return row?{reviewId:row.record.reviewId,recordSha256:row.record.recordSha256,packetId:row.record.request.packetId,receiptSha256:row.consumed.receiptSha256}:null;}

function requestRead(input,resolved,history,source,evidence){const id=resolved.courseIdentity.originalFeatureId;
 const registered=registeredArtifact(resolved.resolvedRepository.repoRoot,input.registrationCommit,id,input.deltaRequestPath);
 let request;try{request=JSON.parse(registered.blob.bytes);}catch{fail('CCA-DELTA-SHAPE');}
 if(!exactOptionalTrust(request,V2_DELTA_KEYS)||request.schema!=='pipeline.critic-delta-request.v1'||canonicalJson(request)!==registered.blob.bytes.toString('utf8')||input.deltaRequestPath!==`specs/${id}/evidence/critic-delta-request-${registered.blob.sha256}.json`)fail('CCA-DELTA-SHAPE');
 const identity=resolved.courseIdentity;
 if(request.featureId!==id||request.manifestPath!==identity.manifestPath||request.courseKey!==identity.courseKey||request.acceptedEnvelopeSha256!==identity.envelopeSha256||request.genesisRecordSha256!==identity.genesisRecordSha256||request.historySha256!==source.historySha256||!equal(request.parent,parentProjection(history.at(-1)))||!equal(request.candidate,source.candidate)||!exactSet(request.changedPaths,source.changedPaths)||!equal(request.deterministicEvidence,evidence.entries))fail('CCA-DELTA-BINDING');
 const split=splitCriticDeltaChangedPaths({repoRoot:resolved.resolvedRepository.repoRoot,featureId:id,baseCommit:source.candidate.base,candidateCommit:source.candidate.commit,changedPaths:source.changedPaths});
 if(!mapCovers(Object.keys(request.pathInvariantMap??{}),split.behaviourPaths,source.changedPaths))fail('CCA-DELTA-MAP');
 return {request,requestSha256:registered.blob.sha256,registration:registered.registration,parentConsumed:history.at(-1)?.consumed??null,source,evidencePaths:split.evidencePaths};}

export function readRegisteredCriticDeltaRequest(input){try{if(!exact(input,['repoRoot','candidateCommit','registrationCommit','requestPath','resolvedCourse']))fail('CCA-DELTA-READ-SHAPE');const r=input.resolvedCourse,h=consumedHistory(r),last=h.at(-1);if(!last)fail('CCA-DELTA-PARENT');const request={...input,baseCommit:last.record.candidate.commit,deltaRequestPath:input.requestPath};const source=runtimeSource(request,r),evidence=deterministic(input.repoRoot,input.registrationCommit,r.courseIdentity.originalFeatureId,source.candidate);return ok(requestRead(request,r,h,source,evidence));}catch(error){return refused(error);}}

export function deriveCriticCourseAdmissionV2({source:bound,acceptedCriterion,consumedHistory:history,deltaRequest,deterministicEvidence:evidence,budgets}){
 const source=bound.source,identity=bound.courseIdentity,parent=parentProjection(history.at(-1));
 const acceptance=acceptedCriterion?.ok?{basis:acceptedCriterion.acceptance.authorityBasis,cryptographicallyAuthenticated:acceptedCriterion.acceptance.cryptographicallyAuthenticated,envelopeSha256:acceptedCriterion.acceptance.envelopeSha256,criterionSourcePath:acceptedCriterion.source.path,criterionSourceSha256:acceptedCriterion.source.sha256,criterionId:acceptedCriterion.locator.criterionId,criterionExcerptSha256:acceptedCriterion.locator.excerptSha256,criterionParserVersion:acceptedCriterion.criterion.parserVersion??'pipeline.critic-criterion-parser.v1',sourceBindingsSha256:acceptedCriterion.acceptance.bindingSha256}:null;
 const projection={schema:'pipeline.critic-course-admission.v2',courseIdentity:identity,source,parent,acceptance,deltaRequestSha256:deltaRequest?.requestSha256??null,deterministicEvidenceSha256:evidence?.sha256??null,budgets,decision:{status:'refused',mode:null,code:'RE-COURSE-INCOMPLETE',affectedInvariantIds:[]}};
 const last=history.at(-1);if(!deltaRequest && last?.consumed.receipt.reviewPass===true && last.record.coverage.complete && last.record.findings.every(f=>f.status!=='open')){projection.decision={status:'stopped-pass',mode:null,code:'RE-CONSUMED-PACKAGE-PASS',affectedInvariantIds:[]};return projection;}
 const d=deltaRequest?.request,attempt={round:budgets.reviewRound,correctionCommits:budgets.correctionCommitCount,requestedMode:history.length?'delta':'full',...(d?{base:d.candidate.base,head:d.candidate.commit,tree:d.candidate.tree,changedPaths:d.changedPaths,changedBehaviorClaims:d.changedBehaviorClaims,priorReceipt:{id:d.parent.reviewId,sha256:d.parent.receiptSha256},pathInvariantMap:d.pathInvariantMap,pathInvariantMapSha256:d.pathInvariantMapSha256,coordinatorImpactConfirmed:d.coordinatorImpactConfirmed,...withTrust(d),impactAmbiguous:d.impactAmbiguous,...(deltaRequest.evidencePaths?.length>0?{evidencePaths:deltaRequest.evidencePaths}:{})}:{})};
 const admission=admitAuthenticatedReviewAttempt({attempt,acceptedCriterion});projection.decision={status:admission.courseGateRequired?'stopped-budget':admission.ok?'admitted':'refused',mode:admission.ok?admission.mode:null,code:admission.code,...(admission.reason?{reason:admission.reason}:{}),affectedInvariantIds:admission.affectedInvariantIds??[]};return projection;}

// PF-75: the commit whose manifest is read for the review unit. The genesis base itself when its manifest already lists the unit path;
// otherwise the first commit of base..candidate whose manifest lists it (a manifest read error counts as not listing it).
function introducingCommit(root,base,candidate,manifestPath,path){
 const lists=(commit)=>{try{return manifestAt(root,commit,manifestPath).value.artifacts.some(e=>e.path===path);}catch{return false;}};
 if(lists(base))return base;
 for(const commit of range(root,base,candidate))if(lists(commit))return commit;
 return fail("CCA-REVIEW-UNIT-REQUIRED");
}

function featureReviewUnit(input,resolved){
 const root=resolved.resolvedRepository.repoRoot,identity=resolved.courseIdentity;
 const path=`specs/${identity.originalFeatureId}/design/critic-review-unit.json`;
 const base=identity.genesisCandidate.base,introduced=introducingCommit(root,base,input.candidateCommit,identity.manifestPath,path);
 const genesis=manifestAt(root,introduced,identity.manifestPath).value;
 const current=manifestAt(root,input.candidateCommit,identity.manifestPath).value;
 const units=genesis.artifacts.filter(e=>e.path===path);
 const unit=units[0];
 if(units.length!==1||!exact(unit,["class","path","sha256","authority","mutability","retention"])||unit.class!=="design"||unit.authority!==false||unit.mutability!=="immutable"||unit.retention!=="retain"||!SHA256.test(unit.sha256??""))fail("CCA-REVIEW-UNIT-REQUIRED");
 if(!current.artifacts.some(e=>equal(unit,e)))fail("CCA-REVIEW-UNIT-BINDING");
 const blob=observedBlob(root,introduced,path);
 if(blob.sha256!==unit.sha256)fail("CCA-REVIEW-UNIT-BINDING");
 let declaration;try{declaration=JSON.parse(blob.bytes);}catch{fail("CCA-REVIEW-UNIT-BINDING");}
 const specs=genesis.artifacts.filter(e=>e.class==="spec"&&e.authority===true);
 if(specs.length!==1||!safe(specs[0].path)||!current.artifacts.some(e=>e.class==="spec"&&e.authority===true&&e.path===specs[0].path))fail("CCA-REVIEW-UNIT-SPEC");
 const observed=readCriticReviewUnit({repoRoot:root,baseCommit:base,candidateCommit:input.candidateCommit,specPath:specs[0].path,logicalWorkIds:declaration.logicalWorkIds,reviewUnitPath:unit.path,...(introduced!==base?{declarationCommit:introduced}:{})});
 if(observed.reference.sha256!==unit.sha256)fail("CCA-REVIEW-UNIT-BINDING");
 assertFeatureCriticReviewUnitOwnership({repoRoot:root,courseKey:identity.courseKey,logicalWorkIds:observed.declaration.logicalWorkIds});
 return {...observed.reference,specPath:observed.declaration.specPath};
}

function runtimeCompose(input,{preparing=false,evidencePaths=null}={}){
 if(!exact(input,withSuccessorOf(V2_REQUEST_KEYS,input))||!MODES.has(input.requestedMode)||![input.baseCommit,input.candidateCommit,input.registrationCommit].every(v=>OID.test(v??''))||!successorOfShape(input))fail('CCA-RUNTIME-SHAPE');
 const resolvedResult=resolveRegisteredCriticCourseIdentity(Object.fromEntries(['repoRoot','featureId','baseCommit','candidateCommit','registrationCommit','acceptedReference',...(Object.hasOwn(input,'successorOf')?['successorOf']:[])].map(k=>[k,input[k]])));if(!resolvedResult.ok){if(resolvedResult.status==='unavailable')unavailable(resolvedResult.code);fail(resolvedResult.code);}const resolved=resolvedResult.value,history=consumedHistory(resolved),source=runtimeSource(input,resolved);
 const last=history.at(-1),pass=last?.consumed.receipt.reviewPass===true&&last.record.coverage.complete&&last.record.findings.every(f=>f.status!=='open');
 // D199 (Glossover CCA-PARENT): real commits after a consumed PASS continue the course as a diff round whose parent is the passed
 // record; the base must be that record's candidate. Without such commits (same candidate, evidence-only range) the PASS still ends the course.
 const continuation=pass&&input.requestedMode==='delta'&&input.baseCommit===last.record.candidate.commit&&input.candidateCommit!==input.baseCommit&&source.correctionCommits.length>0;
 if(!pass && (history.length?input.requestedMode!=='delta':input.requestedMode!=='full'))fail('CCA-REQUESTED-MODE');
 if(last && !pass && last.record.candidate.commit!==input.baseCommit)fail('CCA-PARENT');
 const allCorrections=new Set();
 for(let index=0;index<history.length;index++){
  const record=history[index].record;
  // D204: count each round's corrections from the PREVIOUS round's candidate (identical to diff.base for a diff round); a full-fallback
  // record's diff.base is the course genesis base, which would recount every earlier correction.
  if(index>0)for(const oid of range(resolved.resolvedRepository.repoRoot,history[index-1].record.candidate.commit,record.candidate.commit)){if(!evidenceCommitV2(resolved.resolvedRepository.repoRoot,oid,resolved.courseIdentity.originalFeatureId))allCorrections.add(oid);}
  if(record.course.reviewRound!==index+1||record.course.correctionCommitCount!==allCorrections.size)fail('CCA-HISTORIC-COUNTER-BINDING');
 }
 const previousCount=allCorrections.size;
 const count=history.length?previousCount+source.correctionCommits.filter(oid=>!allCorrections.has(oid)).length:0;
 const budgets={reviewRound:history.length+1,correctionCommitCount:count,maxReviewRounds:CRITIC_DISPATCH_LIMITS.criticRounds,maxCorrectionCommits:CRITIC_DISPATCH_LIMITS.correctionCommits,executionBudgetEvidenceSha256:null};
 if(pass&&!continuation)return {resolved,history,source,evidence:null,criterion:null,delta:null,budgets};
 // Source-owned immutable consumed history fixes the batch's next round.
 // An accepted actual-PASS criterion cannot authorize a fifth invocation.
 // D190: no round or correction-commit count refuses a diff round; a full request with history is refused at CCA-REQUESTED-MODE above. Every later review is REQUESTED as a delta; D204: a delta request that moves a trust boundary or is impact-ambiguous is admitted as an effective full round (RE-DELTA-FALLBACK-FULL, the admission decides, the request never re-declares a flag).
 if(history.length && source.correctionCommits.length===0)fail('CCA-CORRECTION-RANGE');
 source.reviewUnit=featureReviewUnit(input,resolved);
 const evidence=deterministic(resolved.resolvedRepository.repoRoot,input.registrationCommit,resolved.courseIdentity.originalFeatureId,source.candidate,evidencePaths);
 const criterion=null;
 const delta=history.length&&!preparing?(typeof input.deltaRequestPath==='string'?requestRead(input,resolved,history,source,evidence):fail('CCA-DELTA-REQUIRED')):null;
 return {resolved,history,source,evidence,criterion,delta,budgets};
}

function emptyProjection(input,error){return {schema:'pipeline.critic-course-admission.v2',courseIdentity:null,source:null,parent:null,acceptance:null,deltaRequestSha256:null,deterministicEvidenceSha256:null,budgets:null,decision:{status:error?.status??'refused',mode:null,code:error?.code??'CCA-RUNTIME-READBACK',...(error instanceof GenericCriticBatchError&&error.detail?{reason:error.detail}:{}),...(error instanceof GenericCriticBatchError&&Array.isArray(error.releaseActions)&&error.releaseActions.length>0?{releaseActions:error.releaseActions}:{}),affectedInvariantIds:[]}};}

export function readCriticCourseAdmission(input){try{const c=runtimeCompose(input);return deriveCriticCourseAdmissionV2({source:{courseIdentity:c.resolved.courseIdentity,source:c.source},acceptedCriterion:c.criterion,consumedHistory:c.history,deltaRequest:c.delta,deterministicEvidence:c.evidence,budgets:c.budgets});}catch(error){return emptyProjection(input,error);}}

// D223 slice 3: the registration commit of a round, derived (read-only) by the rule the admission itself applies. A candidate commit is
// registered by evidence-only commits that follow it (transport() requires exactly that), so the commits after the candidate on the way to
// HEAD are the only possible registration commits; one qualifies when this module's own admission, asked with that commit as the
// registration commit, ADMITS the request. Exactly one -> derived; none or more than one -> never guessed, never the latest.
export function deriveCriticCourseRegistrationCommit({repoRoot,featureId,baseCommit,candidateCommit,deltaRequestPath=null,limit=32,successorOf=null}){
 const none={status:'none',commits:[]};
 try{
  if(!FEATURE_ID.test(featureId??'')||![baseCommit,candidateCommit].every(v=>OID.test(v??'')))return none;
  const root=realpathSync(repoRoot),head=gitBytes(root,['rev-parse','HEAD'],'CCA-RANGE-READ').toString('utf8').trim();
  const chain=range(root,candidateCommit,head);
  if(chain.length===0||chain.length>limit)return none;
  const admitted=[];
  for(const registrationCommit of chain){
   const admission=readCriticCourseAdmission({repoRoot:root,featureId,baseCommit,candidateCommit,registrationCommit,requestedMode:deltaRequestPath===null?'full':'delta',acceptedReference:null,criterionLocator:null,deltaRequestPath,...(successorOf===null?{}:{successorOf})});
   if(admission?.decision?.status==='admitted')admitted.push(registrationCommit);
  }
  return admitted.length===1?{status:'derived',commit:admitted[0],commits:admitted}:{status:admitted.length===0?'none':'ambiguous',commits:admitted};
 }catch{return none;}}

// C31-L20: the predecessor a CONSUMED first round was admitted with (`--successor-of`), read from what the consumed packet sealed, never from a caller value. The admission stores
// only the digests of its course source and decision; the predecessor is part of the course source (courseIdentity.successor). Each feature the State records as discarded is therefore
// tried as `successorOf` and accepted only when the admission it yields reproduces BOTH sealed digests of the consumed packet. Nothing is stored and no flag is added:
// a pure derivation that answers null (the ordinary course, or no sealed match) and never a guess. Used only for a first round (no registered course history yet): once a round is
// registered, its course binding recovers the successor by itself (recoverSuccessor above).
export function deriveSealedSuccessorOf({repoRoot,featureId,baseCommit,candidateCommit,registrationCommit,packetId}){
 try{
  if(!FEATURE_ID.test(featureId??'')||![baseCommit,candidateCommit,registrationCommit].every(v=>OID.test(v??''))||!/^[a-f0-9]{32}$/u.test(packetId??''))return null;
  const repo=repository(repoRoot),root=repo.repoRoot;
  if(manifestReadable(root,baseCommit,`specs/${featureId}/lifecycle.json`))return null;
  const tree=gitBytes(root,['rev-parse',`${candidateCommit}^{tree}`],'CCA-RANGE-TREE').toString('utf8').trim();
  const claim=readConsumedCourseClaimBinding({resolvedRepository:{repoRoot:root,gitCommonDir:repo.gitCommonDir,controlRoot:repo.controlRoot,registrationCommit},packetId,expectedCandidate:{commit:candidateCommit,tree}});
  if(!claim.ok)return null;
  const matches=[];
  for(const id of discardedFeatureIds(root)){
   if(id===featureId)continue;
   const projection=readCriticCourseAdmission({repoRoot:root,featureId,baseCommit,candidateCommit,registrationCommit,requestedMode:'full',acceptedReference:null,criterionLocator:null,deltaRequestPath:null,successorOf:id});
   const {decision,...subject}=projection;
   if(decision?.status==='admitted'&&sha256Canonical(subject)===claim.value.courseSourceSha256&&sha256Canonical(decision)===claim.value.courseDecisionSha256)matches.push(id);
  }
  return matches.length===1?matches[0]:null;
 }catch{return null;}}

export function prepareRegisteredCriticDeltaRequest(input){try{
 if(!exactOptionalTrust(input,['courseRequest','changedBehaviorClaims','pathInvariantMap','coordinatorImpactConfirmed','trustBoundaryChanged','impactAmbiguous','deterministicEvidencePaths'])||!exact(input.courseRequest,V2_REQUEST_KEYS.filter(k=>k!=='deltaRequestPath')))fail('CCA-DELTA-PREPARE-SHAPE');
 const request={...input.courseRequest,deltaRequestPath:null},c=runtimeCompose(request,{preparing:true,evidencePaths:input.deterministicEvidencePaths});if(!c.history.length)fail('CCA-DELTA-PARENT');
 const i=c.resolved.courseIdentity,descriptor={schema:'pipeline.critic-delta-request.v1',featureId:i.originalFeatureId,manifestPath:i.manifestPath,courseKey:i.courseKey,acceptedEnvelopeSha256:i.envelopeSha256,genesisRecordSha256:i.genesisRecordSha256,historySha256:c.source.historySha256,parent:parentProjection(c.history.at(-1)),candidate:c.source.candidate,changedPaths:c.source.changedPaths,changedBehaviorClaims:input.changedBehaviorClaims,pathInvariantMap:input.pathInvariantMap,pathInvariantMapSha256:sha256Canonical(input.pathInvariantMap),coordinatorImpactConfirmed:input.coordinatorImpactConfirmed,...withTrust(input),impactAmbiguous:input.impactAmbiguous,deterministicEvidence:c.evidence.entries};
 return ok({descriptor,artifact:artifact(`specs/${i.originalFeatureId}/evidence/critic-delta-request-<digest>.json`,descriptor)});
 }catch(error){return refused(error);}}

export function prepareRegisteredCriticCourseAlias(input){try{
 if(!exact(input,['repoRoot','registrationCommit','originalFeatureId','aliasFeatureId','relation','acceptedReference'])||!['rename','split'].includes(input.relation)||![input.originalFeatureId,input.aliasFeatureId].every(v=>FEATURE_ID.test(v??'')))fail('CCA-ALIAS-SHAPE');
 const root=realpathSync(input.repoRoot),original=manifestAt(root,input.registrationCommit,`specs/${input.originalFeatureId}/lifecycle.json`),alias=manifestAt(root,input.registrationCommit,`specs/${input.aliasFeatureId}/lifecycle.json`);
 if(alias.value.feature?.id!==input.aliasFeatureId||alias.value.supersedes!==input.originalFeatureId||!equal(alias.value.candidate,original.value.candidate))fail('CCA-ALIAS-RELATION');
 for(const e of alias.value.artifacts.filter(e=>e.authority===true)){const path=e.path.replace(`specs/${input.aliasFeatureId}/`,`specs/${input.originalFeatureId}/`);if(!original.value.artifacts.some(row=>row.path===path&&row.sha256===e.sha256&&row.authority===true)||observedBlob(root,input.registrationCommit,e.path).sha256!==observedBlob(root,input.registrationCommit,path).sha256)fail('CCA-ALIAS-AUTHORITY');}
 const history=retainedV2(root,input.originalFeatureId,input.registrationCommit);const first=history.rows[0]?.record;if(!first)unavailable('CCA-ALIAS-GENESIS-UNAVAILABLE');const binding=first.courseBinding;if(!binding)unavailable('CCA-ALIAS-V1-GENESIS-UNAVAILABLE');
 acceptedRead(root,input.originalFeatureId,input.acceptedReference);
 const descriptor={schema:'pipeline.critic-course-alias.v1',originalFeatureId:input.originalFeatureId,aliasFeatureId:input.aliasFeatureId,relation:input.relation,parentManifestPath:`specs/${input.originalFeatureId}/lifecycle.json`,parentManifestSha256:original.sha256,aliasManifestPath:`specs/${input.aliasFeatureId}/lifecycle.json`,aliasManifestSha256:alias.sha256,courseKey:binding.courseKey,genesisCandidate:binding.genesisCandidate,genesisRecordSha256:first.recordSha256,acceptedEnvelopeSha256:binding.envelopeSha256};
 return ok({descriptor,artifacts:[input.originalFeatureId,input.aliasFeatureId].map(id=>artifact(`specs/${id}/evidence/critic-course-alias-<digest>.json`,descriptor))});
 }catch(error){return refused(error);}}

/** Explicit same-process launch admission; legacy API5 remains unchanged. */
export function readCriticCourseAdmissionWithLaunchContext(input, options) {
  const empty = (status, code) => Object.freeze({
    schema: "pipeline.critic-course-admission.v2", courseIdentity: null,
    source: null, parent: null, acceptance: null, deltaRequestSha256: null,
    deterministicEvidenceSha256: null, budgets: null,
    decision: { status, mode: null, code, affectedInvariantIds: [] },
  });
  if (options === undefined || (exact(options, []) || exact(options, ["hostDispatchContext"]))
    && options.hostDispatchContext === undefined) {
    return empty("unavailable", "DBLO-CURRENT-HOST-UNAVAILABLE");
  }
  if (!exact(options, ["hostDispatchContext"])) return empty("refused", "DBLO-HANDLE-INVALID");
  const observed = readDispatchBudgetLaunchObservation({ rootDir: input?.repoRoot,
    hostDispatchContext: options.hostDispatchContext });
  if (!observed.ok) return empty(observed.status, observed.code);
  if (observed.value.status === "stopped-budget") return empty("stopped-budget", observed.value.code);
  if (observed.value.status !== "working" && observed.value.status !== "not-applicable") {
    return empty("refused", "DBLO-HANDLE-INVALID");
  }
  return readCriticCourseAdmission(input);
}
