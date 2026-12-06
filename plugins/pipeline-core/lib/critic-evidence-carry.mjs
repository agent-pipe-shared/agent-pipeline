// SPDX-License-Identifier: SUL-1.0
/**
 * Does the Critic evidence of a reviewed commit R stay valid for a candidate commit C? (candidate 19, PO decision 2026-11-04 on open
 * question 2 of docs/adr/draft-authority-carry-forward-and-signed-reconcile-commit.md.)
 *
 * Yes exactly when R is an ancestor of C, the range R..C is not empty, and EVERY path changed between R and C lies in the closed set of
 * lib/administration-documentation-paths.mjs, as a regular, non-executable file (a symbolic link or an executable file named like a
 * document is content). One content path anywhere in the range answers no, also when later commits are administration only. Any fault
 * (unreadable repository, unknown commit, too large a range) answers no: this function fails closed and never throws.
 *
 * The decision is pure repository state: it consults no registration, no private store and no clock. The callers that bind a Critic
 * receipt to it are lib/critic-verify-lifecycle.mjs (record and read of the lifecycle receipt, which the close gate and the push gate
 * both read), lib/critic-course-admission.mjs (the registration delta course) and the readbacks of scripts/push-prepare.mjs.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { CALIBRATION_PATHS } from "./project-authority-read.mjs";
import { administrationDocumentationClassOf } from "./administration-documentation-paths.mjs";
import { promoteRepositoryModeBytes } from "./repository-mode-promote-core.mjs";

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const MAX_RANGE_COMMITS = 512;
const REGULAR = new Set(["000000", "100644"]);
export const CRITIC_EVIDENCE_CARRY_SCHEMA = "pipeline.critic-evidence-carry-decision.v1";

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { shell: false, encoding: "utf8", timeout: 10000, maxBuffer: 8 * 1024 * 1024,
    env: { PATH: process.env.PATH ?? "", LANG: "C", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: GIT_NULL_DEVICE,
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_CONFIG_COUNT: "0", GIT_TERMINAL_PROMPT: "0" } });
  return { status: result.error || result.signal ? null : result.status, stdout: result.stdout ?? "" };
}

function answer(fields) {
  return Object.freeze({ schema: CRITIC_EVIDENCE_CARRY_SCHEMA, carried: false, code: "CEC-UNREADABLE", reviewedCommit: null, candidateCommit: null,
    candidateTree: null, passedOverCommits: Object.freeze([]), changedPaths: Object.freeze([]), offendingPaths: Object.freeze([]), ...fields });
}

/** The changed entries between two commits, or null when unreadable. Each entry: { status, oldMode, newMode, path }. */
function changedEntries(root, from, to) {
  const diff = git(root, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", from, to, "--"]);
  if (diff.status !== 0) return null;
  const fields = diff.stdout.split("\0").filter(Boolean);
  if (fields.length % 2 !== 0) return null;
  const entries = [];
  for (let index = 0; index < fields.length; index += 2) {
    const meta = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/u.exec(fields[index]);
    if (!meta) return null;
    entries.push({ oldMode: meta[1], newMode: meta[2], status: meta[3], path: fields[index + 1] });
  }
  return entries;
}

const CALIBRATION_TWINS = new Set(CALIBRATION_PATHS);
const GIT_ENV = { PATH: process.env.PATH ?? "", LANG: "C", LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: GIT_NULL_DEVICE,
  GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_CONFIG_COUNT: "0", GIT_TERMINAL_PROMPT: "0" };

function blobBytes(root, commit, path) {
  const result = spawnSync("git", ["-C", root, "cat-file", "blob", `${commit}:${path}`], { shell: false, encoding: "buffer", timeout: 10000, maxBuffer: 2 * 1024 * 1024, env: GIT_ENV });
  return !result.error && !result.signal && result.status === 0 ? result.stdout : null;
}

/**
 * C28-ONBOARDING-QUESTIONS (AC-108, PO decision 2026-11-10). The calibration twins are content, so the one commit that moved `repositoryMode` from local-only
 * to remote-tracked ended the Critic carry and the first push could not continue in the same feature. This admits exactly that change and nothing else: the
 * twin is modified (regular file both sides) and the reviewed bytes run through repository-mode-promote.mjs's own rule equal the candidate bytes. Any other byte
 * of the calibration, the other direction, another path or a mode change is still content. Unreadable blobs answer no.
 */
function isRepositoryModePromotion(entry, ctx) {
  if (ctx === null || entry.status !== "M" || entry.oldMode !== "100644" || entry.newMode !== "100644" || !CALIBRATION_TWINS.has(entry.path)) return false;
  const before = blobBytes(ctx.root, ctx.from, entry.path);
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  if (before === null || after === null) return false;
  const promoted = promoteRepositoryModeBytes(before);
  return promoted.ok === true && Buffer.compare(promoted.bytes, after) === 0;
}

/**
 * C48 / C49 (V4 / Claude run finding 17): a PO-approved `configure-verify --replace` commit changes only
 * the `verify` field of `project/pipeline.json` / `.claude/pipeline.json` (zero product code). Checked
 * locally with pure read-only fs/git calls (never importing write-capable authorization modules, which
 * must stay outside `critic-dispatch-preflight.mjs`'s read-only import closure).
 */
const VERIFY_REPLACEMENT_KIND = "replace-verify-command";
const APPROVAL_RECORD_SCHEMA = "pipeline.critical-approval-record.v1";
const HEX64 = /^[a-f0-9]{64}$/u;
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function differsOnlyInVerifyField(beforeBytes, afterBytes) {
  try {
    const before = JSON.parse(beforeBytes.toString("utf8"));
    const after = JSON.parse(afterBytes.toString("utf8"));
    if (!isPlainObject(before) || !isPlainObject(after)) return false;
    const strip = (value) => { const copy = { ...value }; delete copy.verify; return copy; };
    return typeof after.verify === "string" && after.verify.trim() !== ""
      && JSON.stringify(strip(before)) === JSON.stringify(strip(after));
  } catch { return false; }
}

function readVerifyReplacementApprovalStored(commonDir, replacement) {
  if (!isPlainObject(replacement) || typeof replacement.subjectSha256 !== "string" || !HEX64.test(replacement.subjectSha256)
    || !(replacement.proofSha256 === null || (typeof replacement.proofSha256 === "string" && HEX64.test(replacement.proofSha256)))
    || (replacement.mode === "signature") !== (replacement.proofSha256 !== null)) return false;
  const dir = join(resolve(commonDir), "agent-pipeline", "critical-approvals", "approvals", VERIFY_REPLACEMENT_KIND);
  let names = [];
  try { names = readdirSync(dir).filter((name) => name.endsWith(".json") && !name.startsWith(".")).sort(); } catch { return false; }
  for (const name of names) {
    let env; try { env = JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { continue; }
    if (!isPlainObject(env) || env.schema !== APPROVAL_RECORD_SCHEMA || env.kind !== VERIFY_REPLACEMENT_KIND) continue;
    const approval = env.approval;
    if (!isPlainObject(approval) || typeof approval.forCommit !== "string" || approval.forCommit !== env.forCommit
      || approval.approvedAt !== env.approvedAt) continue;
    const storedProof = typeof approval.criticalProof?.proofSha256 === "string" ? approval.criticalProof.proofSha256 : null;
    if (approval.subjectSha256 === replacement.subjectSha256 && storedProof === replacement.proofSha256) return true;
  }
  return false;
}

function isApprovedVerifyReplacementChange(entry, ctx) {
  try {
    if (ctx === null || entry.status !== "M" || entry.oldMode !== "100644" || entry.newMode !== "100644" || !CALIBRATION_TWINS.has(entry.path)) return false;
    const before = blobBytes(ctx.root, ctx.from, entry.path);
    const after = blobBytes(ctx.root, ctx.to, entry.path);
    if (before === null || after === null || !differsOnlyInVerifyField(before, after)) return false;
    const commonRes = git(ctx.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (commonRes.status !== 0) return false;
    const commonDir = commonRes.stdout.trim();
    if (commonDir === "") return false;
    const afterSha256 = createHash("sha256").update(after).digest("hex");
    const transitionDir = join(commonDir, "agent-pipeline", "calibration-verify-commit");
    let names = [];
    try { names = readdirSync(transitionDir).filter((name) => /^[a-f0-9]{64}\.ready\.json$/u.test(name)).sort().slice(0, 1024); } catch { return false; }
    const isAnc = (older, newer) => older === newer || git(ctx.root, ["merge-base", "--is-ancestor", older, newer]).status === 0;
    for (const name of names) {
      let record; try { record = JSON.parse(readFileSync(join(transitionDir, name), "utf8")); } catch { continue; }
      if (record?.schema !== "pipeline.calibration-verify-commit-transition.v1" || record.phase !== "ready"
        || !isPlainObject(record.facts) || !Array.isArray(record.facts.entries)) continue;
      if (!OID.test(record.facts.head ?? "") || !readVerifyReplacementApprovalStored(commonDir, record.facts.replacement)) continue;
      if (!isAnc(ctx.from, record.facts.head) || !isAnc(record.facts.head, ctx.to)) continue;
      if (record.facts.entries.some((item) => item?.path === entry.path && item?.afterSha256 === afterSha256)) return true;
    }
    return false;
  } catch { return false; }
}

/**
 * Candidate 29 (AGY run 3 R1 and the Codex run of 2026-11-13, PO tile "admit the push-preparation paths"). Two more push-preparation changes land
 * after the feature close and ended the carry although the Critic has nothing to review in them:
 *   - the push threat model `project/push-threat-model.md` (push-threat-model-gate.mjs), created or answered when push-init asks for it: a
 *     project document about the signing ceremony, never product behaviour. Admitted when added or modified as a regular file that still
 *     reads as a model (a Markdown heading, at most 1 MiB); a deletion stays content.
 *   - an APPEND to the root `.gitleaksignore` of content-v1 entries that each name a path of the feature evidence or the audit bundle of the
 *     feature in this carry (the close's own security scan flags a public identifier the generated evidence copies; the sanctioned
 *     gitleaks-repair-ignore.mjs --approve-new appends exactly such a line). Every earlier byte stays as it was; an entry for any other path
 *     (source, configuration, a document), a legacy or malformed line, a comment, a removed or rewritten entry is content.
 */
export const PUSH_THREAT_MODEL_PATH = "project/push-threat-model.md";
export const GITLEAKS_IGNORE_PATH = ".gitleaksignore";
const MAX_PUSH_THREAT_MODEL_BYTES = 1024 * 1024;
const CONTENT_V1 = /^content-v1:[a-f0-9]{64}:(.+):[a-zA-Z0-9][a-zA-Z0-9._-]*:[1-9][0-9]*:[1-9][0-9]*$/u;
// The feature evidence and the audit bundle, as paths; the class check below still applies the vetoes and the feature list (a record-only
// evidence path is named by the record-only class first, so the class id alone cannot select these two).
const EVIDENCE_IGNORE_PATH = /^(?:specs\/[^/]+\/evidence|audit-bundles\/[^/]+)\/.+$/u;

function isPushThreatModelChange(entry, ctx) {
  if (ctx === null || entry.path !== PUSH_THREAT_MODEL_PATH || !["A", "M"].includes(entry.status) || entry.newMode !== "100644"
    || !REGULAR.has(entry.oldMode)) return false;
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  if (after === null || after.length === 0 || after.length > MAX_PUSH_THREAT_MODEL_BYTES) return false;
  const text = after.toString("utf8");
  return Buffer.from(text, "utf8").equals(after) && /^#{1,6}[ \t]+\S/mu.test(text);
}

/**
 * C70-D (AC-264; PRD and Spec unchanged): the byte rule of the evidence-only append, one pure function shared with the commit-time stage-0 check
 * (lib/stage0-commit-footprint.mjs). `afterBytes` must be `beforeBytes` plus whole added lines (every earlier byte unchanged, UTF-8 both sides, a
 * final newline), and every added line must be a content-v1 entry whose path `isEvidencePath` admits; a comment, a legacy or blank line, a removed or
 * rewritten entry answers no. Bytes only: the file's status and mode are the caller's checks. Never throws; any fault answers no.
 */
export function isGitleaksIgnoreAppend(beforeBytes, afterBytes, isEvidencePath) {
  try {
    if (!Buffer.isBuffer(beforeBytes) || !Buffer.isBuffer(afterBytes) || typeof isEvidencePath !== "function" || afterBytes.length <= beforeBytes.length) return false;
    const prior = beforeBytes.toString("utf8");
    const next = afterBytes.toString("utf8");
    if (!Buffer.from(prior, "utf8").equals(beforeBytes) || !Buffer.from(next, "utf8").equals(afterBytes)) return false;
    const prefix = prior === "" || prior.endsWith("\n") ? prior : `${prior}\n`;
    if (!next.startsWith(prefix) || !next.endsWith("\n")) return false;
    const added = next.slice(prefix.length, -1).split("\n");
    return added.length > 0 && added.every((line) => {
      const path = CONTENT_V1.exec(line)?.[1];
      return path !== undefined && isEvidencePath(path) === true;
    });
  } catch { return false; }
}

/** The path shape an evidence-only ignore entry may name: feature evidence or audit bundle, minus the vetoed and malformed paths; `featureIds` (a list) binds it to those features. */
export function isEvidenceIgnorePath(path, featureIds = null) {
  return EVIDENCE_IGNORE_PATH.test(path) && administrationDocumentationClassOf(path, { featureIds }) !== null;
}

function isEvidenceIgnoreAppend(entry, ctx, featureIds) {
  if (ctx === null || entry.path !== GITLEAKS_IGNORE_PATH || !["A", "M"].includes(entry.status) || entry.newMode !== "100644"
    || !REGULAR.has(entry.oldMode)) return false;
  const before = entry.status === "A" ? Buffer.alloc(0) : blobBytes(ctx.root, ctx.from, entry.path);
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  if (before === null || after === null) return false;
  return isGitleaksIgnoreAppend(before, after, (path) => isEvidenceIgnorePath(path, featureIds));
}

/**
 * C67C-S3 (AC-108; PRD and Spec unchanged). A consumer's close attempt also commits the adapter `verify-evidence-producer.mjs --prepare` writes (the
 * committed dispatch records and pipeline state are record-only paths already). Admitted when added or modified as a regular, non-executable file whose
 * bytes are exactly the producer's own output (lib/consumer-verify.mjs CONSUMER_VERIFY_ADAPTER). Bound by its SHA-256, not a byte copy: this kernel file
 * takes no import of a write-capable module, and a copied adapter text would read as a dynamic import to the kernel-closure scanner (GMWKC01).
 * critic-evidence-carry.test.mjs pins the digest equal to the real constant. Any other byte, path or mode is content; a deletion is content.
 */
const CONSUMER_VERIFY_ADAPTER_PATH = "project/consumer-verify.mjs";
const PREPARED_CONSUMER_VERIFY_ADAPTER_SHA256 = "8319618a9299814bc5797be8740fce05ac7c523e13b64d2f96ea52523acf97c3";
export const PREPARED_CONSUMER_VERIFY_ADAPTER_DIGEST = PREPARED_CONSUMER_VERIFY_ADAPTER_SHA256;
export const PREPARED_CONSUMER_VERIFY_ADAPTER_LOCATION = CONSUMER_VERIFY_ADAPTER_PATH;

function isPreparedConsumerVerifyAdapter(entry, ctx) {
  if (ctx === null || entry.path !== CONSUMER_VERIFY_ADAPTER_PATH || !["A", "M"].includes(entry.status) || entry.newMode !== "100644"
    || !REGULAR.has(entry.oldMode)) return false;
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  return after !== null && createHash("sha256").update(after).digest("hex") === PREPARED_CONSUMER_VERIFY_ADAPTER_SHA256;
}

/**
 * C71 H2 (W4; AC-264, PRD and Spec unchanged; ADR-0093 addendum 2026-11-29). The triage receipts are written between the review and the acceptance (the close stops on a finding
 * without a receipt, before the acceptance), so the only change of that commit is `project/security-triage-receipts.json`. Admitted when the file is added or modified as a regular,
 * non-executable file of the writer's closed shape and ONLY rows were appended: every earlier row stays byte-identical, and each added row is a well-formed receipt (id sf-<16 hex>, a known decision, a bounded
 * non-empty reason). C72 W2-SEC (C61, PO decision 2026-11-29): the check is structural; it no longer compares a row with the scan evidence (an untracked output every re-scan overwrites). A removed, rewritten or malformed row, another shape or mode is content.
 */
// The receipt module's constants and id rule are inlined, not imported: this file is a guard-maintenance kernel member and the kernel closure (GMWKC01) admits no new first-party import.
// critic-evidence-carry.test.mjs pins every one of them equal to lib/security-triage-receipt.mjs.
export const SECURITY_TRIAGE_RECEIPTS_PATH = "project/security-triage-receipts.json";
const SECURITY_TRIAGE_RECEIPT_SCHEMA = "pipeline.security-triage-receipts.v1";
const TRIAGE_DECISIONS = ["accepted-with-reason", "fixed"];
const TRIAGE_FINDING_ID = /^sf-[0-9a-f]{16}$/u;
const MAX_RECEIPT_REASON = 2000;
const parseJsonBytes = (bytes) => { try { return JSON.parse(bytes.toString("utf8")); } catch { return null; } };
const receiptRowsOf = (bytes) => {
  const document = bytes === null ? null : parseJsonBytes(bytes);
  return isPlainObject(document) && document.schema === SECURITY_TRIAGE_RECEIPT_SCHEMA && Array.isArray(document.receipts) && Object.keys(document).length === 2 ? document.receipts : null;
};

/**
 * Pure byte-level triage receipt append predicate (shared with lib/stage0-commit-footprint.mjs):
 * `afterBytes` must hold the closed receipts schema with every prior row byte-identical and at least one
 * well-formed row appended. `beforeBytes` may be empty (`Buffer.alloc(0)`) for a newly created file.
 */
export function isTriageReceiptAppend(beforeBytes, afterBytes) {
  try {
    if (!Buffer.isBuffer(beforeBytes) || !Buffer.isBuffer(afterBytes)) return false;
    const before = beforeBytes.length === 0 ? [] : receiptRowsOf(beforeBytes);
    const after = receiptRowsOf(afterBytes);
    if (before === null || after === null || after.length <= before.length || !before.every((row, index) => JSON.stringify(row) === JSON.stringify(after[index]))) return false;
    // C72 W2-SEC (C61, PO decision 2026-11-29): structural only. The row is never compared with `evidence/security-latest.json`: that file is untracked and every re-scan overwrites it (a re-scan that changed a finding id made a committed receipt "unreviewed").
    return after.slice(before.length).every((row) => isPlainObject(row) && typeof row.findingId === "string" && TRIAGE_FINDING_ID.test(row.findingId) && TRIAGE_DECISIONS.includes(row.decision)
      && typeof row.reason === "string" && row.reason.trim() !== "" && row.reason.length <= MAX_RECEIPT_REASON);
  } catch { return false; }
}

function isTriageReceiptAppendEntry(entry, ctx) {
  if (ctx === null || entry.path !== SECURITY_TRIAGE_RECEIPTS_PATH || !["A", "M"].includes(entry.status) || entry.newMode !== "100644" || !REGULAR.has(entry.oldMode)) return false;
  const before = entry.status === "A" ? Buffer.alloc(0) : blobBytes(ctx.root, ctx.from, entry.path);
  if (entry.status === "M" && (before === null || before.length === 0)) return false;
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  return before !== null && after !== null && isTriageReceiptAppend(before, after);
}

/**
 * C73 S4d (AC-264; PRD and Spec unchanged; AGY greenfield 070_15 pass 25-26): the per-commit form of the same rule for the follower check of the Critic diagnostic. A commit is a triage-receipt-only commit when it has
 * exactly one parent and its ONLY change is `project/security-triage-receipts.json`, which `isTriageReceiptAppend` admits (regular non-executable file, closed shape, rows only appended, each added row well formed).
 * Any other path beside it, a merge, a rewritten, removed or malformed row, or an unreadable commit answers false; never throws.
 */
export function securityTriageReceiptOnlyCommit(repoRoot, commit) {
  try {
    if (typeof repoRoot !== "string" || repoRoot === "" || !OID.test(commit ?? "")) return false;
    const parents = git(repoRoot, ["rev-list", "--parents", "-n", "1", commit]);
    const ids = parents.stdout.trim().split(/\s+/u);
    if (parents.status !== 0 || ids.length !== 2 || ids[0] !== commit) return false;
    const entries = changedEntries(repoRoot, ids[1], commit);
    return entries !== null && entries.length === 1 && isTriageReceiptAppendEntry(entries[0], { root: repoRoot, from: ids[1], to: commit });
  } catch { return false; }
}

/**
 * C71c (Antigravity existing-repository report): the close names the exact line a project's own .gitignore lacks (`/evidence/`, finish-feature C68 D6), and the commit that
 * adds it lands after the Critic course closed, so it ended the carry and no delta round could be registered any more. Admitted when the root `.gitignore` is added or
 * modified as a regular, non-executable UTF-8 file that, after the change, holds the `/evidence/` line, and whose ignore rules are otherwise unchanged: with comment and
 * blank lines and every rule anchored under the root `evidence/` directory (`/evidence/...`, which `/evidence/` supersedes) set aside, the rule lines before and after are
 * the same sequence. Any other rule added, removed or reordered (a source path, a negation, an unanchored `evidence/`, which would also hide specs/<id>/evidence/) is content.
 * The line is inlined, not imported (kernel closure, GMWKC01); critic-evidence-carry.test.mjs pins it equal to lib/project-onboarding-v3-c34-1.mjs.
 */
export const PROJECT_GITIGNORE_PATH = ".gitignore";
export const PROJECT_EVIDENCE_IGNORE_LINE = "/evidence/";
const ROOT_EVIDENCE_RULE = /^\/evidence\/.*$/u;

function ignoreRuleLines(bytes) {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) return null;
  return text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#"));
}

export function isProjectEvidenceIgnoreChange(beforeBytes, afterBytes) {
  try {
    if (!Buffer.isBuffer(beforeBytes) || !Buffer.isBuffer(afterBytes)) return false;
    const before = ignoreRuleLines(beforeBytes); const after = ignoreRuleLines(afterBytes);
    if (before === null || after === null || !after.includes(PROJECT_EVIDENCE_IGNORE_LINE)) return false;
    const rest = (lines) => lines.filter((line) => !ROOT_EVIDENCE_RULE.test(line));
    const kept = rest(before); const next = rest(after);
    return kept.length === next.length && kept.every((line, index) => line === next[index]);
  } catch { return false; }
}

function isProjectEvidenceIgnoreEntry(entry, ctx) {
  if (ctx === null || entry.path !== PROJECT_GITIGNORE_PATH || !["A", "M"].includes(entry.status) || entry.newMode !== "100644" || !REGULAR.has(entry.oldMode)) return false;
  const before = entry.status === "A" ? Buffer.alloc(0) : blobBytes(ctx.root, ctx.from, entry.path);
  const after = blobBytes(ctx.root, ctx.to, entry.path);
  return before !== null && after !== null && isProjectEvidenceIgnoreChange(before, after);
}

function offending(entries, featureIds, ctx = null) {
  return entries.filter((entry) => !["A", "M", "D"].includes(entry.status) || !REGULAR.has(entry.oldMode) || !REGULAR.has(entry.newMode)
    || (administrationDocumentationClassOf(entry.path, { featureIds }) === null && !isRepositoryModePromotion(entry, ctx)
      && !isApprovedVerifyReplacementChange(entry, ctx) && !isTriageReceiptAppendEntry(entry, ctx)
      && !isPushThreatModelChange(entry, ctx) && !isEvidenceIgnoreAppend(entry, ctx, featureIds) && !isPreparedConsumerVerifyAdapter(entry, ctx)
      && !isProjectEvidenceIgnoreEntry(entry, ctx))).map((entry) => entry.path);
}

const SPEC_DIR_OF_PATH = /^specs\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\//u;
const BOUND_STATE_PATHS = Object.freeze(["project/pipeline-state.json", ".claude/pipeline-state.json"]);

function addBoundSpecDir(set, relPath) {
  if (typeof relPath !== "string") return;
  const dir = SPEC_DIR_OF_PATH.exec(relPath)?.[1];
  if (dir) set.add(dir);
}

/**
 * C46 (dated spec directory carry-forward): returns `[featureId, ...boundSpecDirs]` where `boundSpecDirs`
 * are the `specs/<dir>/` directory names explicitly bound to `featureId` in Git at `commit` (from
 * `specs/<featureId>/lifecycle.json` when `feature.id === featureId`, or from `project/pipeline-state.json` /
 * `.claude/pipeline-state.json` under `activeFeature` / `closedFeatures` matching `featureId`).
 * Unrelated features' directories are never admitted; unreadable metadata fails closed to `[featureId]`.
 */
export function featureBoundDirectoryIds(repoRoot, commit, featureId) {
  if (typeof featureId !== "string" || featureId.length === 0) return [];
  const ids = new Set([featureId]);
  if (typeof repoRoot !== "string" || repoRoot === "" || !OID.test(commit ?? "")) return [...ids];
  const manifestRes = git(repoRoot, ["show", `${commit}:specs/${featureId}/lifecycle.json`]);
  if (manifestRes.status === 0 && manifestRes.stdout) {
    try {
      const manifest = JSON.parse(manifestRes.stdout);
      if (manifest?.feature?.id === featureId) {
        addBoundSpecDir(ids, manifest.feature?.planPath);
        addBoundSpecDir(ids, manifest.feature?.specPath);
        addBoundSpecDir(ids, manifest.reviewUnit?.specPath);
        if (Array.isArray(manifest.artifacts)) {
          for (const entry of manifest.artifacts) {
            if (entry?.authority === true) addBoundSpecDir(ids, entry.path);
          }
        }
      }
    } catch { /* ignore unreadable manifest */ }
  }
  for (const statePath of BOUND_STATE_PATHS) {
    const stateRes = git(repoRoot, ["show", `${commit}:${statePath}`]);
    if (stateRes.status !== 0 || !stateRes.stdout) continue;
    try {
      const state = JSON.parse(stateRes.stdout);
      if (state?.activeFeature?.id === featureId) {
        addBoundSpecDir(ids, state.activeFeature?.planPath);
        addBoundSpecDir(ids, state.planApproval?.poGateAuthority?.planPath);
        addBoundSpecDir(ids, state.planApproval?.poGateAuthority?.specPath);
      }
      if (Array.isArray(state?.closedFeatures)) {
        for (const entry of state.closedFeatures) {
          if (entry?.id === featureId) addBoundSpecDir(ids, entry.planPath);
        }
      }
    } catch { /* ignore unreadable state */ }
  }
  return [...ids];
}

/**
 * @param {{repoRoot: string, reviewedCommit: string, candidateCommit: string, featureIds?: string[]|null}} input
 * `featureIds` restricts the feature-bound classes to those features (null: any feature).
 */
export function decideCriticEvidenceCarry({ repoRoot, reviewedCommit, candidateCommit, featureIds = null } = {}) {
  try {
    if (typeof repoRoot !== "string" || repoRoot === "" || !OID.test(reviewedCommit ?? "") || !OID.test(candidateCommit ?? "")
      || !(featureIds === null || (Array.isArray(featureIds) && featureIds.every((id) => typeof id === "string")))) return answer({ code: "CEC-INPUT" });
    const base = { reviewedCommit, candidateCommit };
    for (const commit of [reviewedCommit, candidateCommit]) {
      if (git(repoRoot, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]).status !== 0) return answer({ ...base, code: "CEC-UNREADABLE" });
    }
    if (reviewedCommit === candidateCommit) return answer({ ...base, code: "CEC-EMPTY-RANGE" });
    const ancestry = git(repoRoot, ["merge-base", "--is-ancestor", reviewedCommit, candidateCommit]).status;
    if (ancestry === 1) return answer({ ...base, code: "CEC-NOT-ANCESTOR" });
    if (ancestry !== 0) return answer({ ...base, code: "CEC-UNREADABLE" });
    const listed = git(repoRoot, ["rev-list", "--reverse", `${reviewedCommit}..${candidateCommit}`]);
    const commits = listed.stdout.split("\n").filter(Boolean);
    if (listed.status !== 0 || commits.some((commit) => !OID.test(commit))) return answer({ ...base, code: "CEC-UNREADABLE" });
    if (commits.length === 0) return answer({ ...base, code: "CEC-EMPTY-RANGE" });
    if (commits.length > MAX_RANGE_COMMITS) return answer({ ...base, code: "CEC-RANGE-TOO-LARGE" });
    const entries = changedEntries(repoRoot, reviewedCommit, candidateCommit);
    const tree = git(repoRoot, ["rev-parse", `${candidateCommit}^{tree}`]);
    if (entries === null || tree.status !== 0 || !OID.test(tree.stdout.trim())) return answer({ ...base, code: "CEC-UNREADABLE" });
    const changedPaths = entries.map((entry) => entry.path);
    const bad = offending(entries, featureIds, { root: repoRoot, from: reviewedCommit, to: candidateCommit });
    if (bad.length > 0) return answer({ ...base, code: "CEC-CONTENT-CHANGED", changedPaths: Object.freeze(changedPaths), offendingPaths: Object.freeze(bad) });
    return answer({ ...base, carried: true, code: "CEC-CARRIED", candidateTree: tree.stdout.trim(),
      passedOverCommits: Object.freeze(commits), changedPaths: Object.freeze(changedPaths) });
  } catch { return answer({ code: "CEC-UNREADABLE" }); }
}

/**
 * The per-commit test of the registration delta course: `commit` has exactly one parent, changes at least one path, every change is an
 * administration or documentation path (regular files only), and the commit does not touch a feature package manifest
 * (lifecycle.json): a manifest change is classified by the registration tests of the course, never as plain administration here.
 */
export function administrationDocumentationOnlyCommit(repoRoot, commit, { featureIds = null } = {}) {
  try {
    if (typeof repoRoot !== "string" || repoRoot === "" || !OID.test(commit ?? "")) return false;
    const parents = git(repoRoot, ["rev-list", "--parents", "-n", "1", commit]);
    const ids = parents.stdout.trim().split(/\s+/u);
    if (parents.status !== 0 || ids.length !== 2 || ids[0] !== commit) return false;
    const entries = changedEntries(repoRoot, ids[1], commit);
    if (entries === null || entries.length === 0) return false;
    return entries.every((entry) => !entry.path.endsWith("/lifecycle.json")) && offending(entries, featureIds, { root: repoRoot, from: ids[1], to: commit }).length === 0;
  } catch { return false; }
}

/**
 * The carry readback of a private lifecycle receipt, or null (no receipt, not a carry receipt, unreadable). Read-only; the receipt itself
 * was verified by readCriticVerifyLifecycle before the caller got here.
 */
export function readCarriedForwardReadback(gitCommonDir, receiptId) {
  try {
    if (typeof gitCommonDir !== "string" || !/^[a-f0-9]{64}$/u.test(receiptId ?? "")) return null;
    const receipt = JSON.parse(readFileSync(join(gitCommonDir, "agent-pipeline", "critic-verify-lifecycle", `${receiptId}.json`), "utf8"));
    const proof = receipt?.carryForward?.proof;
    if (!proof || !OID.test(proof.reviewedCandidate?.commit ?? "") || !Array.isArray(proof.evidenceOnlyCommits)) return null;
    return { reviewedCommit: proof.reviewedCandidate.commit, passedOverCommits: [...proof.evidenceOnlyCommits], route: proof.route ?? "registered-evidence-only" };
  } catch { return null; }
}

const short = (commit) => String(commit).slice(0, 8);

/** One line for a readback: the original reviewed commit and the passed-over commits. Accepts a decision or a carry proof. */
export function describeCriticCarry(carry) {
  const reviewed = carry?.reviewedCommit ?? carry?.reviewedCandidate?.commit;
  const passed = carry?.passedOverCommits ?? carry?.evidenceOnlyCommits ?? [];
  return `Critic evidence of ${short(reviewed)} carried across administration and documentation only commits; passed over ${passed.map(short).join(", ")}`;
}
