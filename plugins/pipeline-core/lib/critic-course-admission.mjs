// SPDX-License-Identifier: SUL-1.0
import { readCriticReviewUnit, assertFeatureCriticReviewUnitOwnership, GenericCriticBatchError } from "./critic-generic-batch.mjs";
import { readDispatchBudgetLaunchObservation } from "./dispatch-budget-launch-observation.mjs";
/** Derive Critic course counters from a validated history, never request prose. */
import { validateCriticReviewHistory, validateCriticReviewLineage } from "./critic-review-lineage.mjs";
import { admitReviewAttempt, admitAuthenticatedReviewAttempt, CRITIC_DISPATCH_LIMITS, canonicalJson, sha256Canonical } from "./review-economy.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { readAcceptedDeliveryContract } from "./pipeline-state-accepted-contract-core.mjs";
import { readConsumedCriticCourseResult, readConsumedCourseClaimBinding } from "./critic-verify-lifecycle.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { derivePoGateRepositoryFingerprint } from "./po-gate-authority.mjs";
import { installEvidenceOnlyFollowerClassifier, validateCriticDiagnostic } from "./critic-diagnostic-evidence.mjs";
import { validateCriticDispositionAddendum } from "./critic-disposition-addendum.mjs";
import { canonicalJson as packetCanonicalJson, readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { administrationDocumentationOnlyCommit } from "./critic-evidence-carry.mjs";
import { locateCourseEvidenceGap } from "./course-evidence-gap.mjs";
import { isSpecAddendumPath } from "./spec-addendum.mjs";
import { bytes as projectAuthorityBytes, resolveProjectAuthorityPaths } from "./project-authority-read.mjs";

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const MODES = new Set(["full", "delta"]);
// Exported for the registration writer of `supersedes` (C30I-S3): one feature id grammar, never a second copy of it.
export const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const SHA256 =/^[a-f0-9]{64}$/u;
const DELTA_KEYS = ["changedPaths", "changedBehaviorClaims", "priorReceipt", "pathInvariantMap", "pathInvariantMapSha256", "coordinatorImpactConfirmed", "trustBoundaryChanged", "impactAmbiguous"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value)
  && Object.keys(value).length === keys.length
  && keys.every((key) => Object.hasOwn(value, key));
// PO decision 2026-11-17 (AC-108): trustBoundaryChanged no longer steers a diff round and a new request does not supply it. Requests and attempts already registered in a running
// course carry it (digest-bound), so a closed key list accepts it when present and when absent; its value is ignored everywhere.
const exactOptionalTrust = (value, keys) => exact(value, keys) || exact(value, keys.filter((key) => key !== "trustBoundaryChanged"));
const withTrust = (source) => (object(source) && Object.hasOwn(source, "trustBoundaryChanged") ? { trustBoundaryChanged: source.trustBoundaryChanged } : {});

export class CriticCourseAdmissionError extends Error {
  constructor(code, detail = null) {
    super("Critic course admission is invalid.");
    this.name = "CriticCourseAdmissionError";
    this.code = code;
    // Where an evidence read failed ({ commit, path }), so a refusal can name the gap instead of only its code.
    if (detail !== null) this.detail = detail;
  }
}
const fail = (code, detail = null) => { throw new CriticCourseAdmissionError(code, detail); };

/**
 * Codex greenfield, candidate 27: a manifest revision named an evidence file its own commit did not hold, and every course read
 * failed with a bare CCA-EVIDENCE-MODE / CCA-EVIDENCE-READ. History is never rewritten and the reader stays strict (PO tile
 * 2026-11-10), so the one way on is a new feature. This text says so, with the commit and the path.
 */
export const COURSE_EVIDENCE_GAP_CODES = Object.freeze(["CCA-EVIDENCE-MODE", "CCA-EVIDENCE-READ"]);
// The locator (read only, names the gap in a refusal text, decides nothing here) lives in its own file so the State writer can use it too.
export { locateCourseEvidenceGap };

export function courseEvidenceGapText(code, detail) {
  if (!COURSE_EVIDENCE_GAP_CODES.includes(code)) return null;
  const where = detail && typeof detail.commit === "string" && typeof detail.path === "string"
    ? `commit ${detail.commit} lists ${detail.path} in the feature manifest, but that commit does not hold it as a regular file`
    : "a revision of the feature manifest lists an evidence file that its own commit does not hold as a regular file";
  return `The Critic course of this feature cannot be read (${code}): ${where}. `
    + "Every course read checks each manifest revision, so this stays true for every later round and takeover of this feature, and history is not rewritten. "
    + "Continue the remaining work as a new feature of rigor 1 (its own PRD and Spec) and run a full Critic over its commits. "
    + "Before that, the PO ends this feature in the PO's own terminal: node ${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs discard-feature --by \"<the PO's name>\" --reason \"<why>\" "
    + "(admitted with a bound Result only because of this damaged course; the agent never supplies the name).";
}

// PF-34: the one refusal whose repair is a sanctioned command. The decision object's keys stay
// closed, so the route travels beside the decision; ${PIPELINE_PLUGIN_ROOT} is a literal placeholder.
const REPAIRS = Object.freeze({
  "CCA-DETERMINISTIC-UNAVAILABLE": "No registered Critic diagnostic evidence binds the candidate. Produce it with scripts/critic-diagnostic-evidence.mjs, leave the evidence files uncommitted under specs/<id>/evidence/ and register them: node ${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-diagnostic-evidence <path> (registration reads the working tree). Then commit the artifact, its log and the manifest in one evidence-only commit (the only form the admission accepts), and rerun critic-dispatch-preflight.mjs with --registration-commit naming it.",
  "CCA-REVIEW-UNIT-REQUIRED": "No commit between the base and the candidate lists a Critic review unit in the feature manifest. Add it: node ${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-review-unit. Then commit both printed paths in one commit. The first review may start from any base on the candidate history that already lists the feature manifest, for example the commit that first added it; the unit may be added after delivery. A course that already has a retained review keeps its first base and cannot use the unit.",
  "CCA-MANIFEST-READ": "The base commit does not hold the feature manifest. Start the first review from the commit that first added the feature manifest, or a later commit that lists it; that commit need not list the review unit. Find it with: git log --diff-filter=A --format=%H -- specs/<id>/lifecycle.json (the last line). If this feature REPLACES a discarded one (the State records it under discardedFeatures) and the review must cover the implementation that predates this manifest, keep the base before that implementation and add --successor-of <feature id of the discarded predecessor> to the same prepare-dispatch.mjs critic or critic-dispatch-preflight.mjs command (first round only; the predecessor must be recorded as discarded in the State).",
});
// C30F-G4: only a feature whose manifest declares a predecessor is told about the successor route.
const SUCCESSOR_REPAIR_SENTENCE = "This manifest declares a predecessor feature (supersedes): when that predecessor is recorded as discarded in the State, the first review may instead start from the commit before the inherited implementation, which must be a strict ancestor of the commit that first added this manifest, and the review then covers the whole inherited range.";
/** Read-only repair text for a refusal code, or null when no sanctioned route exists for it. */
const REPAIRS_EXTRA = {};
Object.assign(REPAIRS_EXTRA, {
  "CCA-DETERMINISTIC-FAILED": "The registered targeted check for the candidate did not pass. Fix the failing check, regenerate the diagnostic evidence with scripts/critic-diagnostic-evidence.mjs, register it WITHOUT committing first (--add-diagnostic-evidence), commit the artifact, its log and the manifest in ONE evidence-only commit, then rerun critic-dispatch-preflight.mjs with --registration-commit naming it.",
  "CCA-DETERMINISTIC-SELECTION": "The delta request names a different set of diagnostic evidence than the one registered. Regenerate the delta request from the currently registered diagnostic evidence paths, then rerun critic-dispatch-preflight.mjs.",
  "CCA-DELTA-REQUIRED": "A retained review exists, so the next review must be a delta. Prepare and register a delta request for the candidate, then rerun critic-dispatch-preflight.mjs with its path.",
  "CCA-SUCCESSOR-OF": "The predecessor named with --successor-of must be a feature the State records as discarded (record it with discard-feature before the review) and, when the feature manifest declares supersedes, must be the same feature. Rerun critic-dispatch-preflight.mjs (or prepare-dispatch.mjs critic) with --successor-of <the discarded predecessor feature id>, or without the flag to review the feature as an ordinary course. The flag only names the predecessor: the review base must still be a strict ancestor of the commit that first added the feature manifest.",
  "CCA-REQUESTED-MODE": "The requested mode does not match the course: the first review is full, every later review is requested as a delta. A delta request that moves a trust boundary or is impact-ambiguous is admitted by the admission itself as an effective full round of the same course (RE-DELTA-FALLBACK-FULL): register it with register-feature-package.mjs --add-delta-request and pass --delta-request, never a full request. Rerun critic-dispatch-preflight.mjs with the mode the course history requires.",
});
const PO_DECIDES = new Set(["CCA-REVIEW-BUDGET-EXHAUSTED", "CCA-ACCEPTANCE", "CCA-ACCEPTANCE-REFERENCE", "CCA-ACCEPTANCE-BINDING", "CCA-GENESIS", "CCA-GENESIS-BINDING", "CCA-ALIAS-GENESIS", "CCA-ALIAS-GENESIS-UNAVAILABLE", "CCA-ALIAS-V1-GENESIS-UNAVAILABLE"]);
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
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * The one derivation of the base a Critic preflight accepts for a feature with registered course history: the candidate of the
 * last registered round. Shared by the preflight's CCA-PARENT refusal and by push-init's remedy, so the two cannot disagree.
 * Features without registered history, or whose history cannot be read, are absent from the result.
 */
export function deriveRegisteredCourseBases({ repoRoot, candidateCommit }) {
  let root;
  try { root = realpathSync(repoRoot); } catch { return []; }
  let names;
  try { names = execFileSync("git", ["-C", root, "ls-tree", "--name-only", "-z", candidateCommit, "specs/"], { encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024 }).toString("utf8").split("\0").filter(Boolean); } catch { return []; }
  const rows = [];
  for (const name of names) {
    const featureId = name.slice("specs/".length);
    if (!FEATURE_ID.test(featureId)) continue;
    try {
      // The same retained-lineage reader the runtime admission uses (retainedV2), so the base named here is the one it accepts.
      const retained = retainedV2(root, featureId, candidateCommit).rows.map((row) => row.record).sort((a, b) => a.course.reviewRound - b.course.reviewRound);
      if (retained.length > 0) rows.push({ featureId, lastRegisteredRound: retained.length, lastRegisteredCandidate: retained.at(-1).candidate.commit });
    } catch { /* a feature without a readable course contributes no base */ }
  }
  return rows.sort((a, b) => a.featureId.localeCompare(b.featureId));
}

/** CCA-PARENT detail for one feature, or null when the feature has no registered history. */
export function criticCourseParentDetail({ repoRoot, featureId, candidateCommit, givenBase }) {
  const row = deriveRegisteredCourseBases({ repoRoot, candidateCommit }).find((entry) => entry.featureId === featureId);
  if (!row) return null;
  return Object.freeze({ lastRegisteredRound: row.lastRegisteredRound, lastRegisteredCandidate: row.lastRegisteredCandidate, expectedBase: row.lastRegisteredCandidate, givenBase });
}

/** The route that admits from a CCA-PARENT state; every step is followed to an admitted dispatch by the preflight test fixture. ${PIPELINE_PLUGIN_ROOT} is a literal placeholder. */
export function criticCourseParentRepair({ detail, candidate, specPath }) {
  const scripts = "${PIPELINE_PLUGIN_ROOT}/scripts";
  return Object.freeze({
    route: "delta-from-last-registered-round",
    decidedBy: "Coordinator",
    reason: `The feature already has a registered Critic course through round ${detail.lastRegisteredRound}; the next review is a diff round whose base is the last registered round's candidate ${detail.expectedBase}, not ${detail.givenBase}. A round that passed but is not registered as lineage is retired by the takeover (steps 1-2) and reviewed again inside that diff. Step 3 needs the diagnostic evidence of the candidate registered first (register-feature-package.mjs --add-diagnostic-evidence).`,
    steps: Object.freeze([
      Object.freeze({ step: 1, command: `node ${scripts}/session-critic-finalizer.mjs inspect-course-takeover --root <root> --request scratch/takeover-inspect.json`, note: "Request file {\"schema\":\"pipeline.session-critic-course-takeover-inspect-request.v1\",\"featureId\":\"<feature>\"} (the verb's --help prints the shape). Copy the printed digestSha256. If it reports CGB-TAKEOVER-COURSE there is no unregistered round: skip step 2." }),
      Object.freeze({ step: 2, command: `node ${scripts}/session-critic-finalizer.mjs supersede-course-takeover --root <root> --request scratch/takeover-supersede.json`, note: "Request file {\"schema\":\"pipeline.session-critic-course-takeover-supersede-request.v1\",\"featureId\":\"<feature>\",\"digestSha256\":\"<digest from step 1>\",\"reason\":\"<short reason>\"}. It retires only the rounds above the registered lineage." }),
      Object.freeze({ step: 3, command: `node ${scripts}/register-feature-package.mjs --root <root> --add-delta-request <input.json>`, note: "Prints deltaRequestPath and commitPaths: commit both, the commit is the registration commit. The input file requires coordinatorImpactConfirmed and impactAmbiguous; pathInvariantMap (an invariant id list for each changed source path; the registered pipeline evidence paths of the range need no entry) and changedBehaviorClaims (derived from the map) are optional; name an input file that does not exist yet and the command writes a skeleton of the changed paths." }),
      Object.freeze({ step: 4, command: `node ${scripts}/critic-dispatch-preflight.mjs --root <root> --base ${detail.expectedBase} --candidate ${candidate} --spec ${specPath} --evidence <evidence> --registration-commit <registration commit of step 3> --delta-request <delta request path printed by step 3> --correction-input-bindings <bindings file>`, note: "<bindings file>: node ${PIPELINE_PLUGIN_ROOT}/scripts/critic-correction-input-bindings.mjs derive --root <root> --base <expectedBase> --head <candidate> --out <file under scratch/>." }),
    ]),
  });
}

function gitBytes(root, args, code, detail = null) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024,
    });
  } catch { fail(code, detail); }
}

function manifestAt(root, commit, path) {
  const bytes = gitBytes(root, ["show", `${commit}:${path}`], "CCA-MANIFEST-READ");
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); }
  catch { fail("CCA-MANIFEST-SHAPE"); }
  if (!object(value) || value.schema !== "pipeline.feature-package.v1"
    || !Array.isArray(value.artifacts)) fail("CCA-MANIFEST-SHAPE");
  return { value, sha256: digest(bytes) };
}

function regularBlobAt(root, commit, path) {
  const row = gitBytes(root, ["ls-tree", "-z", commit, "--", path], "CCA-EVIDENCE-READ", { commit, path }).toString("utf8");
  if (!/^100644 blob [a-f0-9]{40,64}\t[^\0]+\0$/u.test(row)
    || !row.endsWith(`\t${path}\0`)) fail("CCA-EVIDENCE-MODE", { commit, path });
}

/**
 * Read a feature package's retained Critic course from Git, including old
 * manifest revisions. A mutable current manifest cannot erase an earlier
 * immutable lineage registration and silently reset the course to genesis.
 * This read-only result is evidence input, never independent spawn authority.
 */
export function resolveRegisteredCriticCourseHistory({ repoRoot, featureId, candidateCommit }) {
  if (typeof repoRoot !== "string" || !isAbsolute(repoRoot)
    || typeof featureId !== "string" || !FEATURE_ID.test(featureId)
    || typeof candidateCommit !== "string" || !OID.test(candidateCommit)) fail("CCA-SOURCE-SHAPE");
  let root;
  try { root = realpathSync(repoRoot); } catch { fail("CCA-SOURCE-ROOT"); }
  if (gitBytes(root, ["cat-file", "-t", candidateCommit], "CCA-SOURCE-REF").toString("utf8").trim() !== "commit") fail("CCA-SOURCE-REF");
  const manifestPath = join("specs", featureId, "lifecycle.json").replaceAll("\\", "/");
  const commits = gitBytes(root, ["rev-list", "--reverse", candidateCommit, "--", manifestPath], "CCA-SOURCE-HISTORY")
    .toString("utf8").trim().split("\n").filter(Boolean);
  if (commits.length === 0 || commits.length > 512 || commits.some((oid) => !OID.test(oid))) fail("CCA-SOURCE-HISTORY");
  const current = manifestAt(root, candidateCommit, manifestPath);
  if (current.value.feature?.id !== featureId) fail("CCA-MANIFEST-SHAPE");
  const registered = new Map();
  const inspectedPaths = new Map();
  let inspected = 0;
  for (const commit of [...commits, candidateCommit]) {
    const manifest = manifestAt(root, commit, manifestPath).value;
    if (manifest.feature?.id !== featureId) fail("CCA-MANIFEST-SHAPE");
    for (const artifact of manifest.artifacts) {
      if (!object(artifact) || artifact.class !== "candidate-evidence") continue;
      if (typeof artifact.path !== "string" || !artifact.path.startsWith(`specs/${featureId}/evidence/`)
        || artifact.path.split("/").some((part) => part === ".." || part === "." || part === "")
        || !SHA256.test(artifact.sha256)) fail("CCA-REGISTRATION-SHAPE");
      const prior = inspectedPaths.get(artifact.path);
      if (prior) {
        if (prior.sha256 === artifact.sha256) continue;
        if (prior.critic) fail("CCA-REGISTRATION-DRIFT");
      }
      if (++inspected > 4096) fail("CCA-SOURCE-BOUND");
      const bytes = gitBytes(root, ["show", `${commit}:${artifact.path}`], "CCA-EVIDENCE-READ", { commit, path: artifact.path });
      if (digest(bytes) !== artifact.sha256) fail("CCA-EVIDENCE-DIGEST");
      let value;
      try { value = JSON.parse(bytes.toString("utf8")); } catch { value = null; }
      inspectedPaths.set(artifact.path, { sha256: artifact.sha256, critic: value?.schema === "pipeline.critic-review-lineage.v1" });
      if (value?.schema !== "pipeline.critic-review-lineage.v1") continue;
      if (artifact.authority !== false || artifact.mutability !== "immutable"
        || artifact.retention !== "retain") fail("CCA-REGISTRATION-SHAPE");
      regularBlobAt(root, commit, artifact.path);
      registered.set(artifact.path, { sha256: artifact.sha256, record: value });
    }
  }
  const currentPaths = new Map(current.value.artifacts.filter((entry) => object(entry) && entry.class === "candidate-evidence")
    .map((entry) => [entry.path, entry.sha256]));
  for (const [path, entry] of registered) {
    if (currentPaths.get(path) !== entry.sha256) fail("CCA-REGISTRATION-REMOVED");
    regularBlobAt(root, candidateCommit, path);
    const bytes = gitBytes(root, ["show", `${candidateCommit}:${path}`], "CCA-EVIDENCE-READ");
    if (digest(bytes) !== entry.sha256) fail("CCA-EVIDENCE-DIGEST");
  }
  if (registered.size === 0) return Object.freeze({ history: [], historySha256: sha256Canonical([]), manifestPath, manifestSha256: current.sha256, candidateCommit });
  const remaining = new Map([...registered.values()].map(({ record }) => [record.reviewId, record]));
  if (remaining.size !== registered.size) fail("CCA-HISTORY");
  const history = [];
  let parentId = null;
  while (remaining.size > 0) {
    const children = [...remaining.values()].filter((record) => record.parentReviewId === parentId);
    if (children.length !== 1) fail("CCA-HISTORY");
    const child = children[0];
    history.push(child);
    remaining.delete(child.reviewId);
    parentId = child.reviewId;
  }
  if (!validateCriticReviewHistory(history).ok) fail("CCA-HISTORY");
  return Object.freeze({ history: Object.freeze(history), historySha256: sha256Canonical(history), manifestPath, manifestSha256: current.sha256, candidateCommit });
}

/**
 * The retained Critic course of a feature package as the CURRENT registration route writes it: lineage rows of schema v1 AND v2
 * (`resolveRegisteredCriticCourseHistory` above keeps only v1 and stays the reader of the v1-only consumers). The close gate's
 * course-chain cover (check-critic-skip-coverage.mjs, D217 B) reads the course through this function; with the v1-only reader a
 * course registered by `register-feature-package.mjs --add-review-lineage` (v2 rows) read as "no course" and the close ended again in
 * CLOSE-CRITIC-EVIDENCE-MISSING (W8 chain walk, 2026-10-31). Read-only; the rows are ordered by parentage and validated as a history.
 */
export function resolveRetainedCriticCourseRecords({ repoRoot, featureId, candidateCommit }) {
  if (typeof repoRoot !== "string" || !isAbsolute(repoRoot)
    || typeof featureId !== "string" || !FEATURE_ID.test(featureId)
    || typeof candidateCommit !== "string" || !OID.test(candidateCommit)) fail("CCA-SOURCE-SHAPE");
  let root;
  try { root = realpathSync(repoRoot); } catch { fail("CCA-SOURCE-ROOT"); }
  const retained = retainedV2(root, featureId, candidateCommit);
  const history = retained.rows.map((row) => row.record);
  return Object.freeze({ history: Object.freeze(history), historySha256: retained.historySha256, candidateCommit });
}

/** Bind the retained course to an actual Git range without trusting counters. */
export function deriveRegisteredCriticCourseSource({ repoRoot, featureId, baseCommit, candidateCommit }) {
  if (typeof baseCommit !== "string" || !OID.test(baseCommit)) fail("CCA-RANGE-SHAPE");
  const retained = resolveRegisteredCriticCourseHistory({ repoRoot, featureId, candidateCommit });
  const root = realpathSync(repoRoot);
  const baseType = gitBytes(root, ["cat-file", "-t", baseCommit], "CCA-RANGE-BASE").toString("utf8").trim();
  if (baseType !== "commit" && baseType !== "tree") fail("CCA-RANGE-BASE");
  if (baseType === "commit") {
    gitBytes(root, ["merge-base", "--is-ancestor", baseCommit, candidateCommit], "CCA-RANGE-ANCESTRY");
  } else {
    const parentLine = gitBytes(root, ["rev-list", "--parents", "-n", "1", candidateCommit], "CCA-RANGE-ANCESTRY").toString("utf8").trim();
    const emptyTree = gitBytes(root, ["hash-object", "-t", "tree", "--stdin"], "CCA-RANGE-ANCESTRY").toString("utf8").trim();
    if (parentLine !== candidateCommit || baseCommit !== emptyTree) fail("CCA-RANGE-ANCESTRY");
  }
  if (retained.history.length > 0 && retained.history.at(-1).candidate.commit !== baseCommit) fail("CCA-PARENT");
  const candidateTree = gitBytes(root, ["rev-parse", `${candidateCommit}^{tree}`], "CCA-RANGE-TREE").toString("utf8").trim();
  if (!OID.test(candidateTree)) fail("CCA-RANGE-TREE");
  const rangeCommits = baseType === "tree" ? [candidateCommit]
    : gitBytes(root, ["rev-list", "--reverse", `${baseCommit}..${candidateCommit}`], "CCA-RANGE-READ")
      .toString("utf8").trim().split("\n").filter(Boolean);
  if (rangeCommits.length === 0 || rangeCommits.length > 512 || rangeCommits.some((oid) => !OID.test(oid))) fail("CCA-RANGE-READ");
  const changedPaths = gitBytes(root, ["diff", "--name-only", "-z", baseCommit, candidateCommit, "--"], "CCA-RANGE-READ")
    .toString("utf8").split("\0").filter(Boolean);
  if (changedPaths.length === 0 || changedPaths.length > 8192) fail("CCA-RANGE-PATHS");
  return Object.freeze({
    ...retained, baseCommit, candidateTree,
    rangeCommits: Object.freeze(rangeCommits), changedPaths: Object.freeze(changedPaths),
  });
}

// The tracked export of one consumed session Critic review (session-critic-finalizer export): exactly these files under
// specs/<feature>/evidence/critic/<packetId>/; the index schema mirrors SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA there.
const CRITIC_EXPORT_FILES = ["index.json", "receipt.json", "report.md"];
const CRITIC_EXPORT_INDEX_SCHEMA = "pipeline.session-critic-evidence-index.v1";
/**
 * The receipt binding of added Critic export directories (`exports`: dir -> { packetId, files }), shared by the export-only commit and
 * the close commit: each directory holds exactly the three export files, its index binds the receipt and report digests, and the receipt
 * bytes are the canonical consumed receipt of that packet in this repository's private packet store. Throws on a read failure.
 */
function criticExportDirectoriesBound(root, commit, exports, readReceipt) {
  const commonDir = gitBytes(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], "CCA-RANGE-READ").toString("utf8").trim();
  for (const [dir, { packetId, files }] of exports) {
    if (files.length !== CRITIC_EXPORT_FILES.length || !CRITIC_EXPORT_FILES.every((name) => files.includes(name))) return false;
    const blob = (name) => { regularBlobAt(root, commit, `${dir}/${name}`); return gitBytes(root, ["show", `${commit}:${dir}/${name}`], "CCA-EVIDENCE-READ"); };
    const receiptBytes = blob("receipt.json"), report = blob("report.md"), index = JSON.parse(blob("index.json").toString("utf8"));
    const { receipt } = readReceipt({ controlRoot: join(commonDir, "agent-pipeline", "critic-packets"), packetId });
    if (!object(index) || index.schema !== CRITIC_EXPORT_INDEX_SCHEMA || index.packetId !== packetId || report.length === 0
      || index.receiptSha256 !== digest(receiptBytes) || index.reportSha256 !== digest(report)
      || !receiptBytes.equals(Buffer.from(packetCanonicalJson(receipt), "utf8")) || receipt.packetId !== packetId
      || index.candidate?.commit !== receipt.candidate?.commit || index.candidate?.tree !== receipt.candidate?.tree
      || index.reviewPass !== receipt.reviewPass || index.findingCount !== receipt.findingCount) return false;
  }
  return true;
}
/**
 * A commit that only adds exports of consumed Critic reviews is evidence, not unreviewed content (consumer finding N23,
 * 2026-10-30: the export commit after a passed round broke the carry-forward and the lineage transport). Every changed
 * path is a new export file of a feature in `featureIds`; each export directory holds exactly the three files; its index
 * binds the receipt and report digests; and the receipt bytes are the canonical consumed receipt of that packet in this
 * repository's private packet store, so nothing but the export of a review that really happened passes.
 */
export function criticExportOnlyCommit(root, commit, featureIds, readReceipt = readConsumedCandidateReceipt) {
  try {
    const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
    if (parents.length !== 2) return false;
    const fields = gitBytes(root, ["diff", "--name-status", "-z", "--no-renames", parents[1], commit, "--"], "CCA-RANGE-READ").toString("utf8").split("\0").filter(Boolean);
    if (fields.length === 0 || fields.length % 2 !== 0) return false;
    const exports = new Map();
    // G20-35 (w265): the export itself registers its lineage file and the manifest entry listing it. The single commit holding exactly that is
    // an export commit too -- admitted below only after the manifest delta is recomputed from the export (never by path alone).
    const lineage = [];
    let manifestPath = null;
    for (let index = 0; index < fields.length; index += 2) {
      const match = /^specs\/([^/]+)\/evidence\/critic\/([a-f0-9]{32})\/([^/]+)$/u.exec(fields[index + 1]);
      const lineageMatch = /^specs\/([^/]+)\/evidence\/critic-lineage-([a-f0-9]{64})\.json$/u.exec(fields[index + 1]);
      if (fields[index] === "A" && lineageMatch && featureIds.includes(lineageMatch[1])) { lineage.push({ path: fields[index + 1], feature: lineageMatch[1], sha256: lineageMatch[2] }); continue; }
      if (fields[index] === "M" && manifestPath === null && /^specs\/[^/]+\/lifecycle\.json$/u.test(fields[index + 1])
        && featureIds.includes(fields[index + 1].split("/")[1])) { manifestPath = fields[index + 1]; continue; }
      if (fields[index] !== "A" || !match || !featureIds.includes(match[1]) || !CRITIC_EXPORT_FILES.includes(match[3])) return false;
      const key = `specs/${match[1]}/evidence/critic/${match[2]}`;
      if (!exports.has(key)) exports.set(key, { packetId: match[2], files: [] });
      exports.get(key).files.push(match[3]);
    }
    if (!criticExportDirectoriesBound(root, commit, exports, readReceipt)) return false;
    if (lineage.length === 0 && manifestPath === null) return true;
    // The extended form: lineage files and the manifest change come together, one feature, every lineage file named by its own digest and
    // naming one of the exports of this commit, and the manifest after the commit equals the manifest before plus exactly those entries.
    if (lineage.length === 0 || manifestPath === null || exports.size === 0) return false;
    const featureId = manifestPath.split("/")[1];
    if (lineage.some((row) => row.feature !== featureId) || [...exports.keys()].some((dir) => dir.split("/")[1] !== featureId)) return false;
    const packetIds = [...exports.values()].map((row) => row.packetId);
    const entries = lineage.map((row) => {
      regularBlobAt(root, commit, row.path);
      const bytes = gitBytes(root, ["show", `${commit}:${row.path}`], "CCA-EVIDENCE-READ");
      const text = bytes.toString("utf8");
      if (digest(bytes) !== row.sha256 || !object(JSON.parse(text)) || !packetIds.some((packetId) => text.includes(packetId))) throw new Error("lineage file not bound");
      return { class: "candidate-evidence", path: row.path, sha256: row.sha256, authority: false, mutability: "immutable", retention: "retain" };
    });
    const before = manifestAt(root, parents[1], manifestPath).value;
    const after = manifestAt(root, commit, manifestPath).value;
    if (before.feature?.id !== featureId || after.feature?.id !== featureId || !Array.isArray(before.artifacts)) return false;
    return sha256Canonical({ ...before, artifacts: [...before.artifacts, ...entries] }) === sha256Canonical(after);
  } catch { return false; }
}

/**
 * Candidate 15h: the immutable dispatch record an addendum binds is read from the commit when Git tracks it, and otherwise from the
 * working tree. A consumer may keep `evidence/dispatch-record-*.json` out of Git (the close planner and the record writer read them from
 * the working tree); the binding is the addendum's own `recordSha256`, which the validator compares with exactly these bytes, so a changed
 * or foreign file still ends the classification. A symbolic link, a non-regular file or a path outside the root is never read.
 */
function dispatchRecordBytes(root, at, recordPath) {
  try {
    regularBlobAt(root, at, recordPath);
    return gitBytes(root, ["show", `${at}:${recordPath}`], "CCA-EVIDENCE-READ");
  } catch {
    const file = join(root, recordPath);
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || realpathSync(file) !== file) throw new Error("CCA-RECORD-UNSAFE");
    return readFileSync(file);
  }
}

const ADDENDUM_PATH = /^evidence\/dispatch-critic-addendum-([^/]+)\.json$/u;
const ADDENDUM_EVIDENCE_PATH = /^(?:backlog\/)?evidence\/[^/]+\.md$/u;
/**
 * Candidate 15g (consumer finding, close deadlock): the byte-bound Critic disposition addenda the feature close itself instructs the
 * operator to commit ("commit exactly these paths in one evidence-only commit") can only exist AFTER the last Critic round, because they
 * name its packet. Counted as corrections they made the Critic carry-forward to HEAD unsolvable. A commit is an addendum-only commit when
 * it adds, replaces or removes nothing but `evidence/dispatch-critic-addendum-<task>.json` files and the markdown evidence files they
 * reference, every addendum (the new version, or the removed one as it stood in the parent) validates against the immutable dispatch
 * record it names, and every added or replaced markdown file is referenced by an added or replaced addendum, every removed one by a
 * removed addendum, each with its exact digest. A later round retires the addenda of an earlier one (they name its packet), so removing
 * and re-adding them is part of the same evidence flow. Nothing executable or reviewable can ride along: any other path, an extra or
 * unreferenced file, or a source change ends the classification.
 */
export function criticAddendumOnlyCommit(root, commit) {
  try {
    const parents = gitBytes(root, ["rev-list", "--parents", "-n", "1", commit], "CCA-RANGE-READ").toString("utf8").trim().split(/\s+/u);
    if (parents.length !== 2) return false;
    const fields = gitBytes(root, ["diff", "--name-status", "-z", "--no-renames", parents[1], commit, "--"], "CCA-RANGE-READ").toString("utf8").split("\0").filter(Boolean);
    if (fields.length === 0 || fields.length % 2 !== 0) return false;
    const live = [];
    const dropped = [];
    const liveEvidence = new Set();
    const droppedEvidence = new Set();
    for (let index = 0; index < fields.length; index += 2) {
      const status = fields[index];
      const path = fields[index + 1];
      if (!["A", "M", "D"].includes(status)) return false;
      if (ADDENDUM_PATH.test(path)) (status === "D" ? dropped : live).push(path);
      else if (ADDENDUM_EVIDENCE_PATH.test(path)) (status === "D" ? droppedEvidence : liveEvidence).add(path);
      else return false;
    }
    if (live.length + dropped.length === 0) return false;
    // `at` is the commit whose tree holds the addendum: the commit itself for an added or replaced one, its parent for a removed one.
    const referencesOf = (paths, at) => {
      const referenced = new Set();
      for (const path of paths) {
        regularBlobAt(root, at, path);
        const addendum = JSON.parse(gitBytes(root, ["show", `${at}:${path}`], "CCA-EVIDENCE-READ").toString("utf8"));
        const taskId = ADDENDUM_PATH.exec(path)[1];
        if (!object(addendum) || addendum.taskId !== taskId) return null;
        const recordPath = `evidence/dispatch-record-${taskId}.json`;
        const recordBytes = dispatchRecordBytes(root, at, recordPath);
        validateCriticDispositionAddendum(addendum, { recordPath, recordBytes, record: JSON.parse(recordBytes.toString("utf8")) });
        const reference = addendum.criticEvidence;
        regularBlobAt(root, at, reference.path);
        if (digest(gitBytes(root, ["show", `${at}:${reference.path}`], "CCA-EVIDENCE-READ")) !== reference.sha256) return null;
        referenced.add(reference.path);
      }
      return referenced;
    };
    const liveReferenced = referencesOf(live, commit);
    const droppedReferenced = referencesOf(dropped, parents[1]);
    if (liveReferenced === null || droppedReferenced === null) return false;
    return [...liveEvidence].every((path) => liveReferenced.has(path))
      && [...droppedEvidence].every((path) => droppedReferenced.has(path));
  } catch { return false; }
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
      if (!(inside || CLOSE_DOC_PATH.test(path) || CLOSE_STATE_FILES.has(path))) return false;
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
        || ![".json", ".log"].some(suffix => entry.path.endsWith(suffix)) || newPaths.has(entry.path)) return false;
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
// Exact-value flags (`=== true`), as before the profiles had names: a profile that is not one of these shapes decides "not evidence-only".
function evidenceOnlyKind(root, commit, manifestPath, featureId, profile, readReceipt) {
  if (evidenceOnlyCommit(root, commit, manifestPath, featureId)) return "registered";
  if (profile?.exports === true && (criticExportOnlyCommit(root, commit, [featureId], readReceipt)
    || criticAddendumOnlyCommit(root, commit) || (profile.close === true && criticCloseCommit(root, commit, featureId, readReceipt)))) return "registered";
  // AC-108: with the carry profile, a commit that changes only administration and documentation paths is passed over as well.
  if (profile?.exports === true && profile.administration === true && administrationDocumentationOnlyCommit(root, commit, { featureIds: [featureId] })) return "administration";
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
const lineageSchema=v=>['pipeline.critic-review-lineage.v1','pipeline.critic-review-lineage.v2'].includes(v?.schema);
const equal=(a,b)=>canonicalJson(a)===canonicalJson(b);
const safe=v=>typeof v==='string' && v.length<=512 && !/[\\\0\r\n]/u.test(v) && !v.startsWith('/') && v.split('/').every(p=>p && p!=='.' && p!=='..');
const goodEvidence=e=>object(e) && e.class==='candidate-evidence' && e.authority===false && e.mutability==='immutable' && e.retention==='retain' && safe(e.path) && SHA256.test(e.sha256??'');
const ok=value=>({ok:true,value});
const refused=(error)=>({ok:false,status:error?.status??'refused',code:error?.code??'CCA-RUNTIME-READBACK'});
function unavailable(code){const error=new CriticCourseAdmissionError(code);error.status='unavailable';throw error;}
function observedBlob(root,commit,path){if(!safe(path))fail('CCA-PATH');regularBlobAt(root,commit,path);const bytes=gitBytes(root,['show',`${commit}:${path}`],'CCA-EVIDENCE-READ');const row=gitBytes(root,['ls-tree','-z',commit,'--',path],'CCA-EVIDENCE-READ').toString('utf8');return {bytes,sha256:digest(bytes),blobOid:row.split(' ')[2].split('\t')[0],gitMode:'100644'};}
function registeredArtifact(root,commit,featureId,path){
 const manifestPath=`specs/${featureId}/lifecycle.json`,manifest=manifestAt(root,commit,manifestPath);
 const artifact=manifest.value.artifacts.find(e=>e.path===path);
 if(!goodEvidence(artifact)||!path.startsWith(`specs/${featureId}/evidence/`))fail('CCA-REGISTRATION-SHAPE');
 const blob=observedBlob(root,commit,path);if(blob.sha256!==artifact.sha256)fail('CCA-EVIDENCE-DIGEST');
 return {manifest,blob,registration:{manifestPath,manifestSha256:manifest.sha256,path,sha256:blob.sha256,commit,blobOid:blob.blobOid,gitMode:blob.gitMode}};
}
function retainedV2(root,featureId,commit){
 const path=`specs/${featureId}/lifecycle.json`,current=manifestAt(root,commit,path);
 if(current.value.feature?.id!==featureId)fail('CCA-MANIFEST-SHAPE');
 const commits=gitBytes(root,['rev-list','--reverse',commit,'--',path],'CCA-SOURCE-HISTORY').toString('utf8').trim().split('\n').filter(Boolean);
 if(!commits.length||commits.length>512)fail('CCA-SOURCE-HISTORY');
 const seen=new Map(),registered=new Map();
 for(const snapshot of [...commits,commit]){
  const m=manifestAt(root,snapshot,path).value;
  if(m.feature?.id!==featureId)fail('CCA-MANIFEST-SHAPE');
  const currentPaths=new Set(m.artifacts.map(e=>e.path));
  for(const retained of registered.keys())if(!currentPaths.has(retained))fail('CCA-REGISTRATION-REMOVED');
  for(const e of m.artifacts.filter(e=>e.class==='candidate-evidence')){
   if(!goodEvidence(e)||!e.path.startsWith(`specs/${featureId}/evidence/`))fail('CCA-REGISTRATION-SHAPE');
   const old=seen.get(e.path);if(old){if(old.sha256!==e.sha256 && old.retained)fail('CCA-REGISTRATION-DRIFT');if(old.sha256===e.sha256)continue;}
   if(seen.size>4096)fail('CCA-SOURCE-BOUND');
   const blob=observedBlob(root,snapshot,e.path);if(blob.sha256!==e.sha256)fail('CCA-EVIDENCE-DIGEST');
   let record;try{record=JSON.parse(blob.bytes.toString('utf8'));}catch{record=null;}
   seen.set(e.path,{sha256:e.sha256,retained:lineageSchema(record)||record?.schema==='pipeline.critic-course-alias.v1'});
   if(lineageSchema(record)){if(!validateCriticReviewHistory([record]).ok && !validateSingleRecord(record))fail('CCA-HISTORY');registered.set(e.path,{record,firstCommit:snapshot});}
  }
 }
 const rows=[...registered].map(([p,{record}])=>{const r=registeredArtifact(root,commit,featureId,p);return {registration:r.registration,record};});
 const remaining=new Map(rows.map(row=>[row.record.reviewId,row]));if(remaining.size!==rows.length)fail('CCA-HISTORY');
 const ordered=[];let parent=null;
 while(remaining.size){const children=[...remaining.values()].filter(r=>r.record.parentReviewId===parent);if(children.length!==1)fail('CCA-HISTORY');const child=children[0];ordered.push(child);remaining.delete(child.record.reviewId);parent=child.record.reviewId;}
 if(ordered.length&&!validateCriticReviewHistory(ordered.map(r=>r.record)).ok)fail('CCA-HISTORY');
 return {manifest:current,rows:ordered,historySha256:sha256Canonical(ordered.map(r=>r.record))};
}
function validateSingleRecord(record){return validateCriticReviewLineage(record).ok;}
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
 if(successor&&binding&&binding.originalManifestSha256!==successor.manifestSha256)fail('CCA-GENESIS-BINDING');
 const originalManifestSha256=binding?.originalManifestSha256??successor?.manifestSha256??manifestAt(root,genesisCandidate.base,manifestPath).sha256;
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
function transport(root,from,to,original,aliases){
 const aliasIds=aliases.map(a=>a.descriptor.aliasFeatureId),ids=[original,...aliasIds];
 for(const commit of range(root,from,to)){
  if(ids.some(id=>evidenceCommitV2(root,commit,id))||criticExportOnlyCommit(root,commit,ids)||administrationDocumentationOnlyCommit(root,commit,{featureIds:ids}))continue;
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
  if(observation.targeted.status!=='passed')fail('CCA-DETERMINISTIC-FAILED');entries.push({path:artifact.path,sha256:artifact.sha256});}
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
export function splitCriticDeltaChangedPaths({repoRoot,featureId,baseCommit,candidateCommit,changedPaths}){
 const strict={behaviourPaths:Array.isArray(changedPaths)?[...changedPaths]:[],evidencePaths:[]};
 try{
  if(!Array.isArray(changedPaths)||!changedPaths.every(safe)||![baseCommit,candidateCommit].every(v=>OID.test(v??''))||!FEATURE_ID.test(featureId??''))return strict;
  const root=realpathSync(repoRoot),evidence=new Set(),behaviour=new Set();
  for(const commit of range(root,baseCommit,candidateCommit)){
   const parents=gitBytes(root,['rev-list','--parents','-n','1',commit],'CCA-RANGE-READ').toString('utf8').trim().split(/\s+/u);if(parents.length!==2)return strict;
   const names=gitBytes(root,['diff','--name-only','-z','--no-renames',parents[1],commit,'--'],'CCA-RANGE-READ').toString('utf8').split('\0').filter(Boolean);
   // The course's registration rule accepts any registered path; for the key exemption it is confined to the manifest and the feature's own evidence directory.
   const own=name=>name===`specs/${featureId}/lifecycle.json`||name.startsWith(`specs/${featureId}/evidence/`);
   const only=classifyEvidenceOnlyCommit({repoRoot:root,featureId,commit,profile:EVIDENCE_ONLY_PROFILES.followers})!==null||(names.every(own)&&(()=>{try{return evidenceCommitV2(root,commit,featureId);}catch{return false;}})());
   for(const name of names)(only?evidence:behaviour).add(name);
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
function artifact(path,descriptor){const bytes=Buffer.from(canonicalJson(descriptor)),sha256=digest(bytes);return {path:path.replace('<digest>',sha256),sha256,bytes,registration:{class:'candidate-evidence',path:path.replace('<digest>',sha256),sha256,authority:false,mutability:'immutable',retention:'retain'}};}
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
