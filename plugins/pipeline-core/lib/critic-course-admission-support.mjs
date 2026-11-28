// SPDX-License-Identifier: SUL-1.0
// Guard module "critic-course-admission-support" (layer 0), split out of critic-course-admission.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { validateCriticReviewHistory, validateCriticReviewLineage } from "./critic-review-lineage.mjs";
import { canonicalJson, sha256Canonical } from "./review-economy.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { validateCriticDispositionAddendum } from "./critic-disposition-addendum.mjs";
import { canonicalJson as packetCanonicalJson, readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export const MODES = new Set(["full", "delta"]);

// Exported for the registration writer of `supersedes` (C30I-S3): one feature id grammar, never a second copy of it.
export const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export const SHA256 =/^[a-f0-9]{64}$/u;

export const DELTA_KEYS = ["changedPaths", "changedBehaviorClaims", "priorReceipt", "pathInvariantMap", "pathInvariantMapSha256", "coordinatorImpactConfirmed", "trustBoundaryChanged", "impactAmbiguous"];

export const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const exact = (value, keys) => object(value)
  && Object.keys(value).length === keys.length
  && keys.every((key) => Object.hasOwn(value, key));

// PO decision 2026-11-17 (AC-108): trustBoundaryChanged no longer steers a diff round and a new request does not supply it. Requests and attempts already registered in a running
// course carry it (digest-bound), so a closed key list accepts it when present and when absent; its value is ignored everywhere.
export const exactOptionalTrust = (value, keys) => exact(value, keys) || exact(value, keys.filter((key) => key !== "trustBoundaryChanged"));

export const withTrust = (source) => (object(source) && Object.hasOwn(source, "trustBoundaryChanged") ? { trustBoundaryChanged: source.trustBoundaryChanged } : {});

export class CriticCourseAdmissionError extends Error {
  constructor(code, detail = null) {
    super("Critic course admission is invalid.");
    this.name = "CriticCourseAdmissionError";
    this.code = code;
    // Where an evidence read failed ({ commit, path }), so a refusal can name the gap instead of only its code.
    if (detail !== null) this.detail = detail;
  }
}

export const fail = (code, detail = null) => { throw new CriticCourseAdmissionError(code, detail); };

/**
 * Codex greenfield, candidate 27: a manifest revision named an evidence file its own commit did not hold, and every course read
 * failed with a bare CCA-EVIDENCE-MODE / CCA-EVIDENCE-READ. History is never rewritten and the reader stays strict (PO tile
 * 2026-11-10), so the one way on is a new feature. This text says so, with the commit and the path.
 */
export const COURSE_EVIDENCE_GAP_CODES = Object.freeze(["CCA-EVIDENCE-MODE", "CCA-EVIDENCE-READ"]);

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
export const REPAIRS = Object.freeze({
  "CCA-DETERMINISTIC-UNAVAILABLE": "No registered Critic diagnostic evidence binds the candidate. Produce it with scripts/critic-diagnostic-evidence.mjs, leave the evidence files uncommitted under specs/<id>/evidence/ and register them: node ${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-diagnostic-evidence <path> (registration reads the working tree). Then commit the artifact, its log and the manifest in one evidence-only commit (the only form the admission accepts), and rerun critic-dispatch-preflight.mjs with --registration-commit naming it.",
  "CCA-REVIEW-UNIT-REQUIRED": "No commit between the base and the candidate lists a Critic review unit in the feature manifest. Add it: node ${PIPELINE_PLUGIN_ROOT}/scripts/register-feature-package.mjs --root <root> --add-review-unit. Then commit both printed paths in one commit. The first review may start from any base on the candidate history that already lists the feature manifest, for example the commit that first added it; the unit may be added after delivery. A course that already has a retained review keeps its first base and cannot use the unit.",
  "CCA-MANIFEST-READ": "The base commit does not hold the feature manifest. Start the first review from the commit that first added the feature manifest, or a later commit that lists it; that commit need not list the review unit. Find it with: git log --diff-filter=A --format=%H -- specs/<id>/lifecycle.json (the last line). If this feature REPLACES a discarded one (the State records it under discardedFeatures) and the review must cover the implementation that predates this manifest, keep the base before that implementation and add --successor-of <feature id of the discarded predecessor> to the same prepare-dispatch.mjs critic or critic-dispatch-preflight.mjs command (first round only; the predecessor must be recorded as discarded in the State).",
});

// C30F-G4: only a feature whose manifest declares a predecessor is told about the successor route.
export const SUCCESSOR_REPAIR_SENTENCE = "This manifest declares a predecessor feature (supersedes): when that predecessor is recorded as discarded in the State, the first review may instead start from the commit before the inherited implementation, which must be a strict ancestor of the commit that first added this manifest, and the review then covers the whole inherited range.";

/** Read-only repair text for a refusal code, or null when no sanctioned route exists for it. */
export const REPAIRS_EXTRA = {};

export const PO_DECIDES = new Set(["CCA-REVIEW-BUDGET-EXHAUSTED", "CCA-ACCEPTANCE", "CCA-ACCEPTANCE-REFERENCE", "CCA-ACCEPTANCE-BINDING", "CCA-GENESIS", "CCA-GENESIS-BINDING", "CCA-ALIAS-GENESIS", "CCA-ALIAS-GENESIS-UNAVAILABLE", "CCA-ALIAS-V1-GENESIS-UNAVAILABLE"]);

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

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

export function gitBytes(root, args, code, detail = null) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024,
    });
  } catch { fail(code, detail); }
}

export function manifestAt(root, commit, path) {
  const bytes = gitBytes(root, ["show", `${commit}:${path}`], "CCA-MANIFEST-READ");
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); }
  catch { fail("CCA-MANIFEST-SHAPE"); }
  if (!object(value) || value.schema !== "pipeline.feature-package.v1"
    || !Array.isArray(value.artifacts)) fail("CCA-MANIFEST-SHAPE");
  return { value, sha256: digest(bytes) };
}

export function regularBlobAt(root, commit, path) {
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
      // C68 D4 S7b: the legacy-entry rule of the v2 reader (retainedV2, C68 S7): a well-formed outside-path entry that is no lineage record and no course alias is passed over.
      if (goodEvidence(artifact) && !artifact.path.startsWith(`specs/${featureId}/evidence/`) && legacyOutsideEvidence(root, commit, artifact)) continue;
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
export const CRITIC_EXPORT_FILES = ["index.json", "receipt.json", "report.md"];

const CRITIC_EXPORT_INDEX_SCHEMA = "pipeline.session-critic-evidence-index.v1";

/**
 * The receipt binding of added Critic export directories (`exports`: dir -> { packetId, files }), shared by the export-only commit and
 * the close commit: each directory holds exactly the three export files, its index binds the receipt and report digests, and the receipt
 * bytes are the canonical consumed receipt of that packet in this repository's private packet store. Throws on a read failure.
 */
export function criticExportDirectoriesBound(root, commit, exports, readReceipt) {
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

const lineageSchema=v=>['pipeline.critic-review-lineage.v1','pipeline.critic-review-lineage.v2'].includes(v?.schema);

export const safe=v=>typeof v==='string' && v.length<=512 && !/[\\\0\r\n]/u.test(v) && !v.startsWith('/') && v.split('/').every(p=>p && p!=='.' && p!=='..');

export const goodEvidence=e=>object(e) && e.class==='candidate-evidence' && e.authority===false && e.mutability==='immutable' && e.retention==='retain' && safe(e.path) && SHA256.test(e.sha256??'');

export function observedBlob(root,commit,path){if(!safe(path))fail('CCA-PATH');regularBlobAt(root,commit,path);const bytes=gitBytes(root,['show',`${commit}:${path}`],'CCA-EVIDENCE-READ');const row=gitBytes(root,['ls-tree','-z',commit,'--',path],'CCA-EVIDENCE-READ').toString('utf8');return {bytes,sha256:digest(bytes),blobOid:row.split(' ')[2].split('\t')[0],gitMode:'100644'};}

export function registeredArtifact(root,commit,featureId,path){
 const manifestPath=`specs/${featureId}/lifecycle.json`,manifest=manifestAt(root,commit,manifestPath);
 const artifact=manifest.value.artifacts.find(e=>e.path===path);
 if(!goodEvidence(artifact)||!path.startsWith(`specs/${featureId}/evidence/`))fail('CCA-REGISTRATION-SHAPE');
 const blob=observedBlob(root,commit,path);if(blob.sha256!==artifact.sha256)fail('CCA-EVIDENCE-DIGEST');
 return {manifest,blob,registration:{manifestPath,manifestSha256:manifest.sha256,path,sha256:blob.sha256,commit,blobOid:blob.blobOid,gitMode:blob.gitMode}};
}

// C68 S7 (consumer finding 7): an earlier Pipeline version registered verify files directly under the package directory (pushed history,
// never rewritable; the registration route refuses the path today, FPR-VERIFY-PATH). Such an outside-path entry was never part of a course
// and is passed over only when its blob at that snapshot matches its digest and is neither a lineage row nor a course alias; every other
// outside-path entry (unreadable, mismatched, lineage, alias) stays a CCA-REGISTRATION-SHAPE failure.
function legacyOutsideEvidence(root,snapshot,e){
 let record;try{const blob=observedBlob(root,snapshot,e.path);if(blob.sha256!==e.sha256)return false;try{record=JSON.parse(blob.bytes.toString('utf8'));}catch{record=null;}}catch{return false;}
 return !(lineageSchema(record)||record?.schema==='pipeline.critic-course-alias.v1');
}

export function retainedV2(root,featureId,commit){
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
   if(goodEvidence(e)&&!e.path.startsWith(`specs/${featureId}/evidence/`)&&legacyOutsideEvidence(root,snapshot,e))continue;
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

export function artifact(path,descriptor){const bytes=Buffer.from(canonicalJson(descriptor)),sha256=digest(bytes);return {path:path.replace('<digest>',sha256),sha256,bytes,registration:{class:'candidate-evidence',path:path.replace('<digest>',sha256),sha256,authority:false,mutability:'immutable',retention:'retain'}};}
