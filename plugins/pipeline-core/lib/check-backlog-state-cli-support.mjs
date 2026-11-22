// SPDX-License-Identifier: SUL-1.0
// Guard module "check-backlog-state-cli-support" (layer 0), split out of check-backlog-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { INDEX_SCHEMA, isPoAcceptedLostReconciliationEvent, ITEM_SCHEMA, PRE_PUBLIC_CORE_REACHABILITY_KIND, SENTINEL_RECOVERY_CATALOG_SCHEMA, TRANSITION_SCHEMA, canonicalJson, validateProjectClosureReadback } from "./backlog-state.mjs";
import { validateBacklogDeliveryIntent } from "./backlog-delivery-reconciliation.mjs";

export const ITEMS_DIR = "backlog/items";

export const LEDGER_PATH = "backlog/transitions.ndjson";

export const STATUS_PATH = "backlog/STATUS.md";

export const INDEX_PATH = "backlog/index.json";

export const TRANSACTION_PATH = "backlog/.state-transaction.json";

export const SENTINEL_RECOVERY_CATALOG_PATH = "backlog/sentinel-recovery-catalog.json";

// backlog/transitions-phoenix-history.ndjson is an immutable archived copy of
// the Phoenix branch's ledger tail (sequences 145-525), preserved verbatim by
// the Nova/Phoenix merge (commit c181817f) so those entries' original hashes
// stay readable. It is NOT active state: nothing projects it, and it is never
// appended to. This pin -- the file's exact SHA-256 at merge time -- is the
// mechanical check that closes "what stops a real secret from being added to
// this file later" for the two .gitleaks.toml rule exemptions scoped to this
// path: any byte change at all, a genuine edit or a forged appended entry
// alike, fails this check before the exemption could ever cover new content.
// See backlog/README.md for the declaration this pin backs.
export const PHOENIX_HISTORY_PATH = "backlog/transitions-phoenix-history.ndjson";

export const PHOENIX_HISTORY_SHA256 = "a8e5859467aab1d6a72cacc351114ff1f3625660ecaf4d9d2b569abd4c6582c7";

const SHA256 = /^[a-f0-9]{64}$/u;

const OID = /^[a-f0-9]{40}$/u;

const LICENSE_SURFACES = ["LICENSE", "LICENSE-DOCS", "NOTICE", "CONTRIBUTING.md", "README.md", "docs/licensing.md", "third-party-licenses.json"];

export const SCHEMAS = Object.freeze([
  ["backlog/schemas/item.schema.json", ITEM_SCHEMA],
  ["backlog/schemas/transition.schema.json", TRANSITION_SCHEMA],
  ["backlog/schemas/index.schema.json", INDEX_SCHEMA],
  ["backlog/schemas/sentinel-recovery.schema.json", SENTINEL_RECOVERY_CATALOG_SCHEMA],
]);

function exactObject(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join("\n") === [...keys].sort().join("\n");
}

function sha256Canonical(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function validGateProjection(value, channel, candidate, surfaceSetSha256) {
  if (!exactObject(value, ["schema", "channel", "candidate", "surfaceSetSha256", "commandSha256", "gateCommitmentSha256", "result", "projectionSha256"])) return false;
  const payload = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "projectionSha256"));
  return value.schema === "pipeline.snt1-license-gate-projection.v1" && value.channel === channel
    && exactObject(value.candidate, ["commit", "tree"]) && value.candidate.commit === candidate.commit && value.candidate.tree === candidate.tree
    && exactObject(value.result, ["exitCode", "status"]) && value.result.status === "passed" && value.result.exitCode === 0
    && value.surfaceSetSha256 === surfaceSetSha256
    && [value.commandSha256, value.gateCommitmentSha256, value.projectionSha256].every((entry) => SHA256.test(entry ?? ""))
    && value.projectionSha256 === sha256Canonical(payload);
}

export function validReadySnt1Result(value) {
  if (!exactObject(value, ["schema", "licensingDisposition", "privacyDisposition", "candidates", "gates", "surfaces", "resultSha256"]) || value.schema !== "pipeline.snt1-result.v1") return false;
  const dispositionKeys = ["reviewer", "reviewedAt", "status", "dispositionSha256"];
  if (![value.licensingDisposition, value.privacyDisposition].every((entry) => exactObject(entry, dispositionKeys) && entry.status === "approved" && typeof entry.reviewer === "string" && entry.reviewer.length > 0 && /^\d{4}-\d{2}-\d{2}$/u.test(entry.reviewedAt) && SHA256.test(entry.dispositionSha256))) return false;
  if (!exactObject(value.candidates, ["private", "neutral-public"]) || !exactObject(value.gates, ["private", "neutral-public"])) return false;
  for (const channel of ["private", "neutral-public"]) if (!exactObject(value.candidates[channel], ["commit", "tree"]) || !OID.test(value.candidates[channel].commit) || !OID.test(value.candidates[channel].tree)) return false;
  if (!Array.isArray(value.surfaces) || value.surfaces.length !== LICENSE_SURFACES.length || !value.surfaces.every((entry, index) => exactObject(entry, ["path", "sha256"]) && entry.path === LICENSE_SURFACES[index] && SHA256.test(entry.sha256))) return false;
  const surfaceSetSha256 = sha256Canonical(value.surfaces);
  if (!["private", "neutral-public"].every((channel) => validGateProjection(value.gates[channel], channel, value.candidates[channel], surfaceSetSha256))) return false;
  const payload = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "resultSha256"));
  return SHA256.test(value.resultSha256) && value.resultSha256 === sha256Canonical(payload);
}

export function readText(path, findings, label) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    findings.push(`${label} is missing or unreadable`);
    return null;
  }
}

export function regularFile(root, repoPath) {
  if (typeof repoPath !== "string") return false;
  const full = resolve(root, repoPath);
  if (relative(root, full).startsWith("..")) return false;
  try {
    return !lstatSync(full).isSymbolicLink() && statSync(full).isFile();
  } catch {
    return false;
  }
}

/** Repository-relative, forward-slashed form of `repoPath`, as `git ls-files` prints it. */
export function normalizeRepoPath(root, repoPath) {
  return relative(root, resolve(root, repoPath)).split(sep).join("/");
}

/**
 * Which of `repoPaths` Git has in its index, in ONE invocation.
 *
 * Three-valued on purpose. `git ls-files` cannot answer at all outside a work
 * tree or without a git binary, and a project that keeps a backlog without Git
 * must not be told its closure citations are broken — it is the question that is
 * unavailable there, not the answer that is "no". Only `known` may produce a
 * finding; `indeterminate` produces none.
 */
export function trackedPaths(root, repoPaths) {
  const paths = [...new Set(repoPaths.filter((value) => typeof value === "string" && value.trim() !== ""))];
  if (paths.length === 0) return { state: "known", tracked: new Set() };
  const probe = spawnSync("git", ["ls-files", "-z", "--", ...paths], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (!isSuccessfulSpawn(probe)) return { state: "indeterminate", tracked: new Set() };
  return { state: "known", tracked: new Set(probe.stdout.split("\0").filter((entry) => entry !== "")) };
}

/**
 * `absent` | `untracked` | `tracked` | `indeterminate` for one repository path.
 *
 * A closure citation that exists only in the working tree is the failure this
 * distinguishes from a missing file: the local run is green, and every other
 * checkout has a closed item whose cited evidence cannot be read. Presence was
 * never the property the contract needed.
 */
export function repositoryTrackingState(root, repoPath) {
  if (!regularFile(root, repoPath)) return "absent";
  const probe = trackedPaths(root, [repoPath]);
  if (probe.state !== "known") return "indeterminate";
  return probe.tracked.has(normalizeRepoPath(root, repoPath)) ? "tracked" : "untracked";
}

/** The one sentence that both tells the reader what broke and how to clear it. */
export function untrackedEvidenceFinding(label, repoPath) {
  return `${label}: closure_evidence ${repoPath} exists but is not tracked by Git — the citation resolves only in this working tree; stage it (git add ${repoPath}) so every checkout can read it`;
}

function authorityApproval() { return { ok: true, code: "AUTHORITY:VALID" }; }

function gitFileBytes(root, commit, repoPath) {
  const result = spawnSync("git", ["show", `${commit}:${repoPath}`], { cwd: root, encoding: null });
  return isSuccessfulSpawn(result) && Buffer.isBuffer(result.stdout) ? result.stdout : null;
}

/**
 * v2 ordinary transitions point at their immutable delivery intent.  The
 * checker revalidates that intent and its exact authority receipt on every
 * read; a bare v2 event can therefore never become self-authorizing.
 */
export function authorizeCanonicalOrdinaryEvidence(root, { event, evidence }) {
  if (evidence?.kind !== "backlog-delivery-intent" || !regularFile(root, evidence.reference)) return null;
  let intent;
  try { intent = JSON.parse(readFileSync(join(root, evidence.reference), "utf8")); } catch { return null; }
  if (!validateBacklogDeliveryIntent(intent).ok) return null;
  const expected = intent.operation === "initialize" ? [null, "open"]
    : intent.operation === "assign" ? ["open", "in_progress"] : null;
  if (!expected || event.id !== intent.item.id || event.from !== expected[0] || event.to !== expected[1]) return null;
  const authority = intent.authority;
  if (!regularFile(root, authority.receiptPath)) return null;
  let receiptBytes;
  let receipt;
  try { receiptBytes = readFileSync(join(root, authority.receiptPath)); receipt = JSON.parse(receiptBytes); } catch { return null; }
  if (createHash("sha256").update(receiptBytes).digest("hex") !== authority.receiptSha256) return null;
  const receiptKeys = ["schema", "decisionId", "status", "authorizedBy", "operation", "item", "candidate", "recordSha256"];
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)
    || Object.keys(receipt).sort().join("\n") !== receiptKeys.sort().join("\n")
    || receipt.schema !== "pipeline.backlog-delivery-authority.v1" || receipt.status !== "approved"
    || receipt.decisionId !== authority.decisionId || receipt.operation !== intent.operation
    || typeof receipt.authorizedBy !== "string" || receipt.authorizedBy.length === 0
    || !receipt.item || Object.keys(receipt.item).sort().join("\n") !== ["id", "path"].join("\n") || receipt.item.id !== intent.item.id || receipt.item.path !== intent.item.path
    || !(receipt.candidate === null || (receipt.candidate && Object.keys(receipt.candidate).sort().join("\n") === ["commit", "tree"].join("\n")))
    || JSON.stringify(receipt.candidate) !== JSON.stringify(intent.candidate)
    || !/^[a-f0-9]{64}$/u.test(receipt.recordSha256 ?? "")) return null;
  const receiptRecord = { ...receipt }; delete receiptRecord.recordSha256;
  if (createHash("sha256").update(canonicalJson(receiptRecord)).digest("hex") !== receipt.recordSha256) return null;
  if ((intent.operation === "initialize" && authority.kind !== "backlog-intake")
    || (intent.operation === "assign" && authority.kind !== "implementation-activation")) return null;
  if (evidence.commit !== intent.candidate?.commit) {
    // A rebase may preserve an already approved delivery intent while dropping
    // its old candidate object.  The replacement evidence commit is accepted
    // only when it contains the exact current intent and PO receipt bytes.
    // This is deliberately a byte-for-byte continuity proof, not a broad
    // historical-commit waiver.
    const intentBytes = readFileSync(join(root, evidence.reference));
    const rebasedIntentBytes = gitFileBytes(root, evidence.commit, evidence.reference);
    const rebasedReceiptBytes = gitFileBytes(root, evidence.commit, authority.receiptPath);
    if (!rebasedIntentBytes || !rebasedReceiptBytes
      || Buffer.compare(rebasedIntentBytes, intentBytes) !== 0
      || Buffer.compare(rebasedReceiptBytes, receiptBytes) !== 0) return null;
  }
  return authorityApproval();
}

/**
 * A repair disposition is both the amendment's immutable reference and its
 * typed PO authority.  It deliberately enumerates every repaired historical
 * event rather than allowing a broad repair grant.
 */
export function authorizeCanonicalEvidenceAmendment({ evidence, dispositionBytes, dispositionSha256 }) {
  let disposition;
  try { disposition = JSON.parse(Buffer.from(dispositionBytes).toString("utf8")); } catch { return null; }
  const keys = ["schema", "decisionId", "status", "authorizedBy", "candidate", "amendments", "recordSha256"];
  if (!disposition || typeof disposition !== "object" || Array.isArray(disposition)
    || Object.keys(disposition).sort().join("\n") !== keys.sort().join("\n")
    || disposition.schema !== "pipeline.backlog-evidence-repair-disposition.v1"
    || disposition.status !== "approved" || typeof disposition.decisionId !== "string" || disposition.decisionId.length === 0
    || typeof disposition.authorizedBy !== "string" || disposition.authorizedBy.length === 0
    || !disposition.candidate || Object.keys(disposition.candidate).sort().join("\n") !== ["commit", "tree"].join("\n")
    || disposition.candidate.commit !== evidence.replacementCommit || !/^[a-f0-9]{40}$/u.test(disposition.candidate.tree ?? "")
    || !Array.isArray(disposition.amendments)
    || !/^[a-f0-9]{64}$/u.test(disposition.recordSha256 ?? "")) return null;
  const record = { ...disposition }; delete record.recordSha256;
  if (createHash("sha256").update(canonicalJson(record)).digest("hex") !== disposition.recordSha256) return null;
  if (dispositionSha256 !== evidence.dispositionSha256) return null;
  const amendmentKeys = ["targetSequence", "targetEntryHash", "targetCommit", "replacementCommit", "idempotencyKey"];
  const match = disposition.amendments.find((entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\n") === amendmentKeys.sort().join("\n") && entry.targetSequence === evidence.targetSequence
    && entry.targetEntryHash === evidence.targetEntryHash && entry.targetCommit === evidence.targetCommit
    && entry.replacementCommit === evidence.replacementCommit && entry.idempotencyKey === evidence.idempotencyKey);
  return match ? authorityApproval() : null;
}

export function projectReadbackFindings(root, item) {
  const { metadata } = item;
  if (metadata.owner !== metadata.closure_repository) {
    return [`${item.path}: project closure_repository must match the configured item project binding`];
  }
  const receiptPath = metadata.closure_readback;
  if (!regularFile(root, receiptPath)) return [`${item.path}: closure_readback is missing or not a regular repository file`];
  let receipt;
  try {
    receipt = JSON.parse(readFileSync(join(root, receiptPath), "utf8"));
  } catch {
    return [`${item.path}: closure_readback must be valid JSON`];
  }
  return validateProjectClosureReadback(receipt, {
    repository: metadata.closure_repository,
    configuredRepository: metadata.owner,
    commit: metadata.closure_commit,
  }).map((error) => `${item.path}: closure_readback ${error}`);
}

export function localCommitExists(root, oid) {
  const result = spawnSync("git", ["cat-file", "-e", `${oid}^{commit}`], { cwd: root, stdio: "ignore" });
  return isSuccessfulSpawn(result);
}

/**
 * 38 ledger events (sequences 1-38, dated 2026-07-19 through 2026-07-22: the
 * original 2026-07-20 canonical-ledger migration plus its immediate
 * Sentinel-recovery, PO-license-disposition, close-retro, scope-extension,
 * and Windows-containment follow-on events) cite evidence commits that do
 * not exist as reachable objects in this repository — almost certainly lost
 * in the sanctioned 2026-08-01 history rewrite.
 *
 * NVA-LEDGER-B (2026-08-16) changed what this table DOES: `evidence.commit is
 * not a reachable local Git commit` is now classified DRIFT (never blocking)
 * for every ledger event, known or not — see BACKLOG_FINDING_SEVERITY and
 * classifyBacklogFindings in ../lib/backlog-state.mjs, which decide pass/fail
 * on their own. This table's only remaining job is to LABEL a drift finding
 * as belonging to this previously-diagnosed historical batch (`knownHistoricalBatch:
 * true` on the returned drift entry) versus a brand-new unreachable commit
 * nobody has triaged yet (`false`). It no longer decides the exit code.
 *
 * NOTE: the source backlog item's own original diagnosis claimed a single
 * evidence.commit shared by all 38 events. Reading the ledger directly (this
 * file's own contract, not that item's prose) shows the real composition is
 * eight distinct (commit, actor, evidence.kind) triples:
 *   - sequences 1-12:  933e1a8d... / backlog-migration        / baseline-migration
 *   - sequences 13-14: 8720bf3f... / sentinel-implementation  / license-boundary-recovery
 *   - sequence 15:     a798db6d... / po                       / po-license-disposition
 *   - sequence 16:     cb821946... / close-retro              / close-retro
 *   - sequences 17-31: 6df2e8a0... / sentinel-recovery        / sentinel-backlog-recovery
 *   - sequences 32-36: a09b69b1... / sentinel-scope-extension / sentinel-scope-extension
 *   - sequence 37:     e21933be... / pipeline                 / sentinel-windows-containment
 *   - sequence 38:     e21933be... / pipeline                 / sentinel-windows-containment-closure
 * (the last two share one commit under two different kinds — direct proof
 * the label below keys on the full triple, never the commit alone).
 * NVA-BLDRIFT-01 (2026-08-12) pinned only the first triple and explicitly
 * scoped the remaining seven out as future work; NVA-BLDRIFT-02 (2026-08-16)
 * closed that scope and corrected the source item's own Description/Proposal
 * to match this composition.
 *
 * This is deliberately NOT a blanket label for any `evidence.kind`, actor, or
 * commit value alone: only an event whose commit/actor/kind ALL match one of
 * these eight exact triples is labelled known. A future event citing any
 * other unreachable commit is still DRIFT (per the table above) but is
 * labelled unknown, i.e. worth fresh triage.
 *
 * QG-06 disclosure (guardrails/quality-gates.md): owner is the PO (2026-08-12
 * decision on the source item, reaffirmed by NVA-BLDRIFT-02 on 2026-08-16 and
 * by NVA-LEDGER-B on 2026-08-16, which is the change that stopped this table
 * from deciding blocking/non-blocking). Permanent, no expiry: the cited
 * commit objects were lost in the 2026-08-01 history rewrite, and the
 * ledger's append-only design forbids ever repointing sequences 1-38 at a
 * different evidence.commit — there is no future event at which this label
 * could be retired.
 */
const KNOWN_UNREACHABLE_HISTORICAL_LEDGER_EVENTS = Object.freeze([
  { commit: "933e1a8d17d6c7bed040d13f8fccca2511fff9dc", actor: "backlog-migration", kind: "baseline-migration" },
  { commit: "8720bf3f6abfd79bbe6f42d8ff7b54211645c378", actor: "sentinel-implementation", kind: "license-boundary-recovery" },
  { commit: "a798db6d45f2fc113f66d01400d7ea70fcef9427", actor: "po", kind: "po-license-disposition" },
  { commit: "cb8219464937cfc4cb7ff50e2bf5579bfa78f6b5", actor: "close-retro", kind: "close-retro" },
  { commit: "6df2e8a068cba1e6de5410ea5fe23d2c2ca72e59", actor: "sentinel-recovery", kind: "sentinel-backlog-recovery" },
  { commit: "a09b69b11d636f424fafb98aeae948f282bb7338", actor: "sentinel-scope-extension", kind: "sentinel-scope-extension" },
  { commit: "e21933be86bea8735de7e407f94cff48cffd7bd8", actor: "pipeline", kind: "sentinel-windows-containment" },
  { commit: "e21933be86bea8735de7e407f94cff48cffd7bd8", actor: "pipeline", kind: "sentinel-windows-containment-closure" },
  { commit: "2b9f9adf8db832ba47e5a5a34736020dd78b27d0", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "2b9f9adf8db832ba47e5a5a34736020dd78b27d0", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
  { commit: "d48f1686697cf76cfebe3a4138497c7af2730ddb", actor: "backlog-reconciliation", kind: "item-file-reconciliation" },
]);

const UNREACHABLE_COMMIT_FINDING = /^ledger event (\d+): evidence\.commit is not a reachable local Git commit$/u;

const INVALID_COMMIT_FORMAT_FINDING = /^ledger event (\d+): evidence\.commit must be a full lowercase Git commit OID$/u;

const CLOSURE_COMMIT_DRIFT_FINDING = /^items: (.+) closure_commit must equal its final ledger evidence\.commit$/u;

export const ACCEPTED_LEDGER_EVENT_403_REASON = "accepted-ledger-event-403-abbreviated-oid";

export const ACCEPTED_LOST_RECONCILIATION_BATCH_REASON = "accepted-po-2026-09-15-lost-reconciliation-batch";

const ACCEPTED_LEDGER_EVENT_403 = Object.freeze({
  sequence: 403,
  id: "pipeline.codex-read-only-steps-escalate-individually-instead-of-once",
  from: "in_progress",
  to: "closed",
  at: "2026-08-11",
  actor: "backlog-reconciliation",
  entryHash: "cebb80de1690b19e03b5a5fb196e1ba6cab8328cb07c859e67b6a3851a7a8861",
  previousHash: "2cf371ccf4aca78f1a9257c4259c3943fdc04f4c1b46bcc170e2db2eaf25cc3f",
  evidenceCommit: "181b7730",
  evidenceKind: "item-file-reconciliation",
  evidenceReference: "backlog/items/2026-08-09-codex-read-only-steps-escalate-individually-instead-of-once.md",
});

/**
 * Label (never filter) exactly the "unreachable evidence.commit" DRIFT
 * findings produced for the known 2026-07-19..2026-07-22 historical batch.
 * Severity itself is already decided by classifyBacklogFindings; this only
 * says whether a given drift finding is a member of the previously-diagnosed
 * batch. Never keyed off the finding text alone — each candidate finding is
 * re-checked against the actual event data (commit, actor, evidence.kind)
 * before it is labelled known, so an unrelated unreachable evidence commit
 * (any other value, or a known commit under a different actor/kind) is
 * labelled unknown and still worth fresh triage.
 */
export function isKnownHistoricalUnreachableFinding(finding, events) {
  const match = UNREACHABLE_COMMIT_FINDING.exec(finding);
  if (!match) return false;
  const event = events[Number(match[1]) - 1];
  return KNOWN_UNREACHABLE_HISTORICAL_LEDGER_EVENTS.some((known) => event?.actor === known.actor
    && event?.evidence?.kind === known.kind
    && event?.evidence?.commit === known.commit);
}

export function isAcceptedLostReconciliationFinding(finding, events) {
  const match = UNREACHABLE_COMMIT_FINDING.exec(finding);
  if (!match) return false;
  const physicalIndex = Number(match[1]) - 1;
  return isPoAcceptedLostReconciliationEvent(events[physicalIndex], physicalIndex);
}

function isAcceptedLedgerEvent403(event, physicalIndex) {
  const accepted = ACCEPTED_LEDGER_EVENT_403;
  return physicalIndex === accepted.sequence - 1
    && event?.sequence === accepted.sequence
    && event?.id === accepted.id
    && event?.from === accepted.from
    && event?.to === accepted.to
    && event?.at === accepted.at
    && event?.actor === accepted.actor
    && event?.entryHash === accepted.entryHash
    && event?.previousHash === accepted.previousHash
    && event?.evidence?.commit === accepted.evidenceCommit
    && event?.evidence?.kind === accepted.evidenceKind
    && event?.evidence?.reference === accepted.evidenceReference;
}

/**
 * Return the recorded acceptance reason for the two DRIFT findings caused by
 * the immutable abbreviated OID at ledger event 403. The match binds the
 * physical position, sequence, transition identity, chain hashes, and
 * evidence tuple. A similar future short OID therefore remains unaccepted.
 */
export function knownAcceptedBacklogDrift(finding, events) {
  const ledgerMatch = INVALID_COMMIT_FORMAT_FINDING.exec(finding);
  if (ledgerMatch) {
    const physicalIndex = Number(ledgerMatch[1]) - 1;
    return isAcceptedLedgerEvent403(events[physicalIndex], physicalIndex)
      ? ACCEPTED_LEDGER_EVENT_403_REASON
      : null;
  }

  const closureMatch = CLOSURE_COMMIT_DRIFT_FINDING.exec(finding);
  if (closureMatch?.[1] !== ACCEPTED_LEDGER_EVENT_403.id) return null;
  const finalPhysicalIndex = events.findLastIndex((event) => event?.id === closureMatch[1]
    && event?.evidence?.kind !== "reachability-amendment"
    && event?.evidence?.kind !== PRE_PUBLIC_CORE_REACHABILITY_KIND);
  return isAcceptedLedgerEvent403(events[finalPhysicalIndex], finalPhysicalIndex)
    ? ACCEPTED_LEDGER_EVENT_403_REASON
    : null;
}

export function reachabilityAmendmentFindings(root, event) {
  const findings = [];
  const label = `ledger event ${event.sequence}`;
  const reference = event?.evidence?.reference;
  if (!regularFile(root, reference)) return [`${label}: reachability amendment reference is missing`];
  const blob = spawnSync("git", ["rev-parse", `${event.evidence.commit}:${reference}`], {
    cwd: root,
    encoding: "utf8",
  });
  const blobOid = String(blob.stdout ?? "").trim();
  if (!isSuccessfulSpawn(blob) || blobOid !== event.evidence.referenceBlobOid) {
    findings.push(`${label}: referenceBlobOid does not bind the reachable commit projection`);
  }
  const historical = spawnSync("git", ["show", `${event.evidence.commit}:${reference}`], {
    cwd: root,
    encoding: null,
  });
  const historicalSha = isSuccessfulSpawn(historical)
    ? createHash("sha256").update(historical.stdout).digest("hex")
    : null;
  // The amendment binds the exact historical projection at evidence.commit.
  // Current item bytes are deliberately not part of that historical binding:
  // they may legitimately evolve, including in a later ledger recovery.
  if (historicalSha !== event.evidence.referenceSha256) {
    findings.push(`${label}: referenceSha256 does not bind the exact retained projection`);
  }
  return findings;
}

/**
 * An item-hash-amendment's claimed commit must actually contain content
 * hashing to the claimed itemSha256 -- provenance for the corrected binding,
 * independent of whether current item bytes still match it (that live check
 * happens separately, every run, in loadBacklogState).
 */
export function itemHashAmendmentFindings(root, event) {
  const label = `ledger event ${event.sequence}`;
  const reference = event?.evidence?.reference;
  if (!regularFile(root, reference)) return [`${label}: item hash amendment reference is missing`];
  const historical = spawnSync("git", ["show", `${event.evidence.commit}:${reference}`], {
    cwd: root,
    encoding: null,
  });
  const historicalSha = isSuccessfulSpawn(historical)
    ? createHash("sha256").update(historical.stdout).digest("hex")
    : null;
  if (historicalSha !== event.evidence.itemSha256) {
    return [`${label}: itemSha256 does not bind the claimed amendment commit`];
  }
  return [];
}
