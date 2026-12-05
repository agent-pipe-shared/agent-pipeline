// SPDX-License-Identifier: SUL-1.0
// Guard module "pipeline-state-c34-7" (layer 6), split out of pipeline-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { derivePlanLifecycle, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { RESULT_RECONCILIATION_FENCE, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { createAuthorityRevisionIntent } from "../lib/authority-revision-proof.mjs";
import { criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { authorizeCriticalActionCommand } from "./po-human-approval.mjs";
import { SCHEMA_ID, parseExactFlags } from "../lib/pipeline-state-core.mjs";
import { physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, defaultGitCandidate, stateRelativePath } from "../lib/pipeline-state-plan-approval-core.mjs";
import { acquireContinuityLock, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { CONTINUITY_RESULT_MAX_BYTES, bootstrapJournalMac, defaultGitCommonDir, ensureBootstrapPrivateDirectory, exactObjectKeys, observeBootstrapPrivateDirectory, psFacadeOps, readPrivateBootstrap, readStateRaw, writePrivateBootstrap } from "./pipeline-state-c34-1.mjs";
import { safeRequestFile, sameJson } from "./pipeline-state-c34-2.mjs";
import { canonicalIso, canonicalResultBootstrapBytes, rebindMarker } from "./pipeline-state-c34-5.mjs";
import { AUTHORITY_REVISION_REQUEST_INPUT_SCHEMA, isDraftAuthority, resultBootstrapManifestPath, resultBootstrapPath } from "./pipeline-state-c34-6.mjs";

// ---- PHX-0B: continuity-authority PRD/Spec revision writer (Phoenix §7) ----
/**
 * `continuity-authority-revision-plan` / `-apply` / `-recover`.
 *
 * A scoped human design-revision decision replaces the active feature's PRD/Spec
 * authority bytes recorded at `continuity.authority.{prd,spec}` -- the same pair every
 * other continuity writer treats as immutable once initialized. `-plan` derives ONE
 * closed read-only request via `createAuthorityRevisionIntent` (../lib/authority-
 * revision-proof.mjs) and writes no State. `-apply` re-derives the identical request
 * fresh from CURRENT reality (closing the TOCTOU gap a planner leaves open), consumes
 * the caller-injected `authorityRevisionApproval` proof result rather than verifying a
 * signature itself, and commits the postimage as a transaction: a private, HMAC-
 * authenticated recovery journal (mirroring `feature-package-apply`'s git-common-dir
 * journal) is published BEFORE the State bytes are touched and retained -- never
 * deleted -- on every failure path; only a confirmed post-write readback retires it.
 * `-recover` never re-derives the plan and never re-reads a git candidate -- it replays
 * only the exact frozen postimage bytes the journal already carries, or confirms the
 * exact retained preimage, after a fresh byte-identical reread of the CURRENT State
 * file (never a temporary file).
 *
 * The plan's own stdout document IS the `--request-file` `-apply` consumes: it embeds
 * the fixed `postimage.updatedAt` the plan used, so apply never calls the clock again
 * for the postimage it writes -- only for the (separately, freshly re-checked) expiry.
 */
export const AUTHORITY_REVISION_SUBCOMMANDS = new Set([
  "continuity-authority-revision-plan",
  "continuity-authority-revision-apply",
  "continuity-authority-revision-recover",
]);

const AUTHORITY_REVISION_PLAN_SCHEMA = "pipeline.continuity-authority-revision-plan.v1";

const AUTHORITY_REVISION_APPLY_SCHEMA = "pipeline.continuity-authority-revision-apply.v1";

const AUTHORITY_REVISION_RECOVER_SCHEMA = "pipeline.continuity-authority-revision-recover.v1";

const AUTHORITY_REVISION_RECEIPT_SCHEMA = "pipeline.continuity-authority-revision-receipt.v1";

// F2: `.v1` predates `expiresAt` (added for PX0-AC-06); a journal a prior build left
// pending across the upgrade must still load, not fail closed with AR-JOURNAL. Current
// code only ever WRITES `.v2` -- there is no path that writes a `.v1` journal anymore.
const AUTHORITY_REVISION_JOURNAL_SCHEMA_V1 = "pipeline.continuity-authority-revision-journal.v1";

const AUTHORITY_REVISION_JOURNAL_SCHEMA_V2 = "pipeline.continuity-authority-revision-journal.v2";

const AUTHORITY_REVISION_JOURNAL_SCHEMA = AUTHORITY_REVISION_JOURNAL_SCHEMA_V2;

const AUTHORITY_REVISION_JOURNAL_KEYS_V1 = ["schema", "intentSha256", "planSha256", "preStateSha256", "postStateSha256", "postStateBase64", "receipt", "mac"];

const AUTHORITY_REVISION_JOURNAL_KEYS_V2 = ["schema", "intentSha256", "planSha256", "preStateSha256", "postStateSha256", "postStateBase64", "expiresAt", "receipt", "mac"];

// Must match phoenix-authority-approval.mjs's `approval` object schema and key order
// EXACTLY: `deps.authorityRevisionApproval` performs a strict JSON.stringify comparison.
const AUTHORITY_REVISION_APPROVAL_SCHEMA = "pipeline.continuity-authority-revision-approval.v1";

const AUTHORITY_REVISION_PRD_PATH_RE = /^specs\/[A-Za-z0-9._:-]+\/prd_[A-Za-z0-9._:-]+\.md$/u;

function readAuthorityRevisionFile(dir, relativePath) {
  const path = safeRequestFile(dir, relativePath);
  if (path === null) return { ok: false, code: "AR-REQUEST-FILE" };
  let raw;
  try { raw = readFileSync(path); } catch { return { ok: false, code: "AR-REQUEST-FILE" }; }
  let value;
  try { value = JSON.parse(raw.toString("utf8")); } catch { return { ok: false, code: "AR-REQUEST-JSON" }; }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, code: "AR-REQUEST-JSON" };
  return { ok: true, raw, value };
}

/**
 * F5: dedup keyed on `intentSha256` alone would silently merge a hash COLLISION --
 * two DIFFERENT receipts that happen to share an `intentSha256` string -- into a
 * single retained entry, discarding one of them without a trace. A genuine duplicate
 * re-splice of the SAME closed intent is deterministic (every `durableReceipt` field
 * is derived from the same frozen intent value inside `buildAuthorityRevisionPlan`),
 * so it always produces a byte-for-byte identical receipt; anything that shares the
 * digest but not the content is therefore never a legitimate replay and must fail
 * closed rather than silently merge OR silently append a second entry under an
 * ambiguous, already-claimed correlation key. Exported (not inlined at the call site)
 * so this decision is directly unit-testable: a genuine SHA-256 collision cannot be
 * constructed in a test, but two hand-built receipt objects sharing an `intentSha256`
 * with different content can.
 */
export function mergeAuthorityRevisionReceipt(priorReceipts, durableReceipt) {
  const list = Array.isArray(priorReceipts) ? priorReceipts : [];
  const priorByIntent = list.find((entry) => entry?.intentSha256 === durableReceipt.intentSha256);
  if (priorByIntent === undefined) return { ok: true, receipts: [...list, durableReceipt] };
  if (!sameJson(priorByIntent, durableReceipt)) return { ok: false, code: "AR-RECEIPT-COLLISION" };
  return { ok: true, receipts: list };
}

/**
 * Re-derivable from either a `--proposal-file` (plan) or the intent embedded in a
 * previously-planned `--request-file` (apply): both are the same closed shape
 * `createAuthorityRevisionIntent` accepts, and every check below re-reads reality
 * fresh -- nothing here trusts a cached observation.
 */
function buildAuthorityRevisionPlan(dir, existing, proposal, updatedAt, deps = {}) {
  if (existing.status !== "ok") return { ok: false, code: "AR-STATE-UNAVAILABLE" };
  if (!canonicalIso(updatedAt)) return { ok: false, code: "AR-UPDATED-AT" };
  const state = existing.state;
  if (!state?.activeFeature || !state?.continuity || state.schema !== SCHEMA_ID || state.gateEstimate !== undefined) {
    return { ok: false, code: "AR-NO-ACTIVE-FEATURE" };
  }
  let intent;
  try { intent = createAuthorityRevisionIntent(proposal); } catch { return { ok: false, code: "AR-INTENT-INVALID" }; }
  const value = intent.value;
  const stateFile = physicalRebindFile(dir, stateRelativePath(dir));
  if (stateFile === null || stateFile.sha256 !== sha256Bytes(existing.raw)) return { ok: false, code: "AR-STATE-IDENTITY" };
  const continuity = state.continuity;
  if (!validateContinuityState(continuity, state.activeFeature.id).ok || continuity.featureId !== state.activeFeature.id) {
    return { ok: false, code: "AR-CONTINUITY-INVALID" };
  }
  if (continuity.queueHead?.dispatch !== null || continuity.blocker !== null || continuity.decisionTxn !== null
    || continuity.closeTransition != null || continuity.recovery !== null || continuity.acknowledgedFinal !== null) {
    return { ok: false, code: "AR-CONTINUITY-BUSY" };
  }
  if (state.activeFeature.id !== value.featureId) return { ok: false, code: "AR-FEATURE-MISMATCH" };
  if (state.activeFeature.phase !== "design" || value.decision.scope.phase !== "design"
    || value.decision.scope.featureId !== state.activeFeature.id) return { ok: false, code: "AR-DECISION-SCOPE" };
  if (continuity.revision !== value.expectedRevision || continuity.revision >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, code: "AR-REVISION-STALE" };
  }
  if (sha256Bytes(existing.raw) !== value.preStateSha256) return { ok: false, code: "AR-PRESTATE-STALE" };
  const nowIso = (deps.now ?? (() => new Date().toISOString()))();
  if (!(Date.parse(value.expiresAt) > Date.parse(nowIso))) return { ok: false, code: "AR-EXPIRED" };
  const observedCandidate = (deps.gitCandidate ?? defaultGitCandidate)(dir);
  if (!observedCandidate.ok || observedCandidate.commit !== value.candidate.commit || observedCandidate.tree !== value.candidate.tree) {
    return { ok: false, code: "AR-CANDIDATE-STALE" };
  }
  if (continuity.authority.prd.path !== value.oldAuthority.prd.path || continuity.authority.prd.sha256 !== value.oldAuthority.prd.sha256
    || continuity.authority.spec.path !== value.oldAuthority.spec.path || continuity.authority.spec.sha256 !== value.oldAuthority.spec.sha256) {
    return { ok: false, code: "AR-OLD-AUTHORITY-STALE" };
  }
  if (!AUTHORITY_REVISION_PRD_PATH_RE.test(value.nextAuthority.prd.path)) return { ok: false, code: "AR-NEXT-PRD-PATH" };
  if (value.nextAuthority.spec.path !== `${dirname(value.nextAuthority.prd.path).split(sep).join("/")}/spec.md`) {
    return { ok: false, code: "AR-NEXT-SPEC-PATH" };
  }
  if (value.nextAuthority.prd.path === value.oldAuthority.prd.path && value.nextAuthority.prd.sha256 === value.oldAuthority.prd.sha256
    && value.nextAuthority.spec.path === value.oldAuthority.spec.path && value.nextAuthority.spec.sha256 === value.oldAuthority.spec.sha256) {
    return { ok: false, code: "AR-NO-CHANGE" };
  }
  const newPrd = physicalRebindFile(dir, value.nextAuthority.prd.path);
  const newSpec = physicalRebindFile(dir, value.nextAuthority.spec.path);
  if (newPrd === null || newSpec === null || newPrd.sha256 !== value.nextAuthority.prd.sha256 || newSpec.sha256 !== value.nextAuthority.spec.sha256) {
    return { ok: false, code: "AR-NEXT-AUTHORITY-STALE" };
  }
  let newPrdText;
  try { newPrdText = new TextDecoder("utf-8", { fatal: true }).decode(newPrd.bytes); } catch { return { ok: false, code: "AR-NEXT-PRD-TEXT" }; }
  const marker = rebindMarker(newPrdText);
  if (marker === null || marker.digest !== newSpec.sha256) return { ok: false, code: "AR-NEXT-PRD-MARKER" };

  // PX0-AC-05: a public-safe correlated receipt -- stable operation/reason classes,
  // public path+digest references, decision/candidate/evidence references, a typed
  // outcome. Deliberately excludes `dir`/`root`/any absolute path, any raw command,
  // any prompt text, and any user/account or machine identifier.
  //
  // F4/courseDecisionReceipts convention: `casOutcome`. This function runs exactly once
  // per revision -- only from `-apply`, always BEFORE it is known whether that same
  // invocation will finish the write itself or crash and leave it for a later
  // `-recover` roll-forward to complete. `-recover` never re-derives this object; it
  // replays the exact frozen bytes this call produces (PX0-AC-06's own "must not infer
  // success from a temporary file" / exact-byte-replay contract, which this file's own
  // AR05f test asserts by design: the SAME receipt is retained whichever path commits
  // it). So `casOutcome` records the one fact that's true and stable at build time
  // either way -- the revision is applied to State once this postimage is durably
  // written -- not which invocation physically performed that write; "applied fresh"
  // vs. "recovered via completing forward" remains visible instead in each command's
  // own (non-durable) response `status` (`applied` vs. `recovered-postimage`), unchanged
  // by this fix.
  const receipt = {
    schema: AUTHORITY_REVISION_RECEIPT_SCHEMA,
    operation: "continuity-authority-revision",
    reasonClass: "design-authority-revision",
    featureId: state.activeFeature.id,
    oldAuthority: { prd: value.oldAuthority.prd, spec: value.oldAuthority.spec },
    nextAuthority: { prd: value.nextAuthority.prd, spec: value.nextAuthority.spec },
    decision: value.decision,
    candidate: value.candidate,
    evidence: value.evidence,
    casOutcome: "applied",
  };

  const nextState = structuredClone(state);
  nextState.continuity.revision += 1;
  nextState.continuity.authority = {
    ...nextState.continuity.authority,
    prd: { path: value.nextAuthority.prd.path, sha256: value.nextAuthority.prd.sha256 },
    spec: { path: value.nextAuthority.spec.path, sha256: value.nextAuthority.spec.sha256 },
  };
  nextState.continuity.resume = { ...nextState.continuity.resume, sourceRevision: nextState.continuity.revision };
  nextState.updatedAt = updatedAt;
  if (!validateContinuityState(nextState.continuity, state.activeFeature.id).ok) return { ok: false, code: "AR-POSTIMAGE-INVALID" };

  // PX0-AC-05 (durable retention): a receipt correlated by `intentSha256` is spliced
  // into the SAME nextState object BEFORE it is written once -- no second write pass --
  // so it survives independently of the private recovery journal (retired on success)
  // and of stdout. Lives as a top-level sibling of `continuity` (not inside it): the
  // continuity record's own closed shape is validated by lib/continuity-state.mjs's
  // ROOT_KEYS, out of this change's scope. Append-only and idempotent by correlation
  // key so a receipt is never duplicated if this ever re-splices onto a State that
  // already carries it -- F5: `mergeAuthorityRevisionReceipt` re-derives/compares the
  // underlying content, not just the `intentSha256` string, before treating two
  // entries as the same duplicate (see its own doc comment).
  const priorReceipts = Array.isArray(state.authorityRevisionReceipts) ? state.authorityRevisionReceipts : [];
  const durableReceipt = { ...receipt, intentSha256: intent.sha256 };
  const merged = mergeAuthorityRevisionReceipt(priorReceipts, durableReceipt);
  if (!merged.ok) return { ok: false, code: merged.code };
  nextState.authorityRevisionReceipts = merged.receipts;

  const nextStateBytes = Buffer.from(`${JSON.stringify(nextState, null, 2)}\n`, "utf8");

  const payload = {
    schema: AUTHORITY_REVISION_PLAN_SCHEMA,
    intent: value,
    intentSha256: intent.sha256,
    preimage: { revision: continuity.revision, stateSha256: sha256Bytes(existing.raw), authority: { prd: continuity.authority.prd, spec: continuity.authority.spec } },
    postimage: {
      revision: nextState.continuity.revision,
      stateSha256: sha256Bytes(nextStateBytes),
      authority: { prd: nextState.continuity.authority.prd, spec: nextState.continuity.authority.spec },
      updatedAt,
    },
    receipt,
  };
  return { ok: true, payload, planSha256: sha256CanonicalJson(payload), intentSha256: intent.sha256, nextState, nextStateBytes, receipt };
}

function authorityRevisionPrivatePaths(dir, deps = {}) {
  const common = (deps.gitCommonDir ?? defaultGitCommonDir)(dir);
  if (!common?.ok || typeof common.path !== "string") return null;
  try {
    const root = realpathSync(common.path);
    if (root !== resolve(common.path) || !lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink()) return null;
    const namespace = join(root, "agent-pipeline");
    const base = join(namespace, "continuity-authority-revision");
    return { root, namespace, base, key: join(base, "key"), journal: join(base, "journal") };
  } catch { return null; }
}

function loadAuthorityRevisionJournal(dir, deps = {}) {
  const paths = authorityRevisionPrivatePaths(dir, deps);
  if (paths === null || !observeBootstrapPrivateDirectory(paths)) return { ok: false, code: "AR-JOURNAL-GIT-COMMON-DIR" };
  const key = readPrivateBootstrap(paths.key);
  const raw = readPrivateBootstrap(paths.journal);
  if (raw === null) return { ok: true, journal: null, paths, key };
  if (key === null || key.byteLength !== 32) return { ok: false, code: "AR-JOURNAL" };
  try {
    const value = JSON.parse(raw.toString("utf8"));
    const isV2 = value?.schema === AUTHORITY_REVISION_JOURNAL_SCHEMA_V2;
    const isV1 = !isV2 && value?.schema === AUTHORITY_REVISION_JOURNAL_SCHEMA_V1;
    const keys = isV2 ? AUTHORITY_REVISION_JOURNAL_KEYS_V2 : AUTHORITY_REVISION_JOURNAL_KEYS_V1;
    if (!(isV1 || isV2)
      || !exactObjectKeys(value, keys)
      || !SHA256_RE.test(value.intentSha256)
      || !SHA256_RE.test(value.planSha256)
      || !SHA256_RE.test(value.preStateSha256)
      || !SHA256_RE.test(value.postStateSha256)
      || typeof value.postStateBase64 !== "string"
      || (isV2 && (typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt))))
      || value.receipt === null || typeof value.receipt !== "object" || Array.isArray(value.receipt)
      || !SHA256_RE.test(value.mac)) return { ok: false, code: "AR-JOURNAL" };
    const { mac, ...core } = value;
    if (bootstrapJournalMac(key, core) !== mac) return { ok: false, code: "AR-JOURNAL" };
    // F2: a `.v1` journal never had a frozen `expiresAt` to check against -- `expiresAt:
    // null` here is the in-memory sentinel `runAuthorityRevisionRecoverCommand` reads to
    // preserve the OLD unconditional-roll-forward behavior for this ONE legacy case only,
    // never written back to disk.
    const journal = isV1 ? { ...value, expiresAt: null } : value;
    return { ok: true, journal, paths, key };
  } catch { return { ok: false, code: "AR-JOURNAL" }; }
}

/** Publishes the journal BEFORE any State byte is touched. `wx`-only: never overwrites a pending one. */
function publishAuthorityRevisionJournal(dir, record, deps = {}) {
  const paths = authorityRevisionPrivatePaths(dir, deps);
  if (!ensureBootstrapPrivateDirectory(paths)) return false;
  let key = readPrivateBootstrap(paths.key);
  if (key === null) { key = randomBytes(32); if (!writePrivateBootstrap(paths.key, key)) return false; }
  if (key.byteLength !== 32) return false;
  const core = {
    schema: AUTHORITY_REVISION_JOURNAL_SCHEMA,
    intentSha256: record.intentSha256,
    planSha256: record.planSha256,
    preStateSha256: record.preStateSha256,
    postStateSha256: record.postStateSha256,
    postStateBase64: record.postStateBytes.toString("base64"),
    // PX0-AC-06: the frozen intent's own expiry, carried through so `-recover` can run
    // its one fresh binding check (expiry against `deps.now`) without re-deriving the
    // plan or re-reading a git candidate. Inside `core` -> MAC-protected exactly like
    // every other journal field.
    expiresAt: record.expiresAt,
    receipt: record.receipt,
  };
  const bytes = Buffer.from(`${JSON.stringify({ ...core, mac: bootstrapJournalMac(key, core) })}\n`, "utf8");
  return writePrivateBootstrap(paths.journal, bytes, false);
}

/** Retires the journal. Only ever called after a confirmed, matching postimage readback. */
function retireAuthorityRevisionJournal(paths) {
  try { return ensureBootstrapPrivateDirectory(paths) && (unlinkSync(paths.journal), syncDirectory(paths.base).ok); } catch { return false; }
}

function parseAuthorityRevisionApplyFlags(rest) {
  const parsed = parseExactFlags(rest, new Set(["request-file", "request-sha256", "lock-token"]));
  if (!parsed.ok || !SHA256_RE.test(parsed.value["request-sha256"])) return null;
  return { requestFile: parsed.value["request-file"], requestSha256: parsed.value["request-sha256"], lockToken: parsed.value["lock-token"] };
}

function runAuthorityRevisionPlanCommand(dir, rest, deps) {
  const parsed = parseExactFlags(rest, new Set(["proposal-file"]));
  if (!parsed.ok) { console.error("Error: continuity-authority-revision-plan requires exactly --proposal-file <repo-relative-json>."); return 2; }
  const read = readAuthorityRevisionFile(dir, parsed.value["proposal-file"]);
  if (!read.ok) { console.error(`Error: continuity-authority-revision-plan refused (${read.code}); zero mutation.`); return 2; }
  const updatedAt = deps.now();
  const built = buildAuthorityRevisionPlan(dir, readStateRaw(dir), read.value, updatedAt, deps);
  if (!built.ok) { console.error(`Error: continuity-authority-revision-plan refused (${built.code}); zero mutation.`); return 2; }
  console.log(JSON.stringify({ ...built.payload, planSha256: built.planSha256 }, null, 2));
  return 0;
}

function authorityRevisionRequestDocValid(requestDoc) {
  return requestDoc?.schema === AUTHORITY_REVISION_PLAN_SCHEMA
    && requestDoc.intent && typeof requestDoc.intent === "object" && !Array.isArray(requestDoc.intent)
    && typeof requestDoc.intentSha256 === "string" && SHA256_RE.test(requestDoc.intentSha256)
    && typeof requestDoc.planSha256 === "string" && SHA256_RE.test(requestDoc.planSha256)
    && requestDoc.postimage && typeof requestDoc.postimage.updatedAt === "string"
    && requestDoc.receipt && typeof requestDoc.receipt === "object" && !Array.isArray(requestDoc.receipt);
}

function runAuthorityRevisionApplyCommand(dir, rest, deps) {
  const parsed = parseAuthorityRevisionApplyFlags(rest);
  if (parsed === null) {
    console.error("Error: continuity-authority-revision-apply requires exactly --request-file <repo-relative-json> --request-sha256 <sha256> --lock-token <token>.");
    return 2;
  }
  const readRaw = readAuthorityRevisionFile(dir, parsed.requestFile);
  if (!readRaw.ok) { console.error(`Error: continuity-authority-revision-apply refused (${readRaw.code}); zero mutation.`); return 2; }
  if (sha256Bytes(readRaw.raw) !== parsed.requestSha256) { console.error("Error: continuity-authority-revision-apply refused (AR-REQUEST-DIGEST-MISMATCH); zero mutation."); return 2; }
  const requestDoc = readRaw.value;
  if (!authorityRevisionRequestDocValid(requestDoc)) { console.error("Error: continuity-authority-revision-apply refused (AR-REQUEST-SHAPE); zero mutation."); return 2; }
  const intentValue = requestDoc.intent;

  if (typeof deps.authorityRevisionApproval !== "function") {
    console.error("Error: continuity-authority-revision-apply refused (AR-APPROVAL-UNAVAILABLE); zero mutation."
      + " This command run alone has no PO proof check wired in: --request-file, --request-sha256 and --lock-token are not enough."
      + " Get the request and its digest from continuity-authority-revision-plan --proposal-file <repo-relative-json>,"
      + " then apply through the signed authority-revision route that supplies the PO proof, not by repeating this call.");
    return 2;
  }
  const approvalCheck = deps.authorityRevisionApproval({
    repoRoot: dir,
    schema: AUTHORITY_REVISION_APPROVAL_SCHEMA,
    featureId: intentValue.featureId,
    phase: intentValue.decision?.scope?.phase,
    oldAuthority: intentValue.oldAuthority,
    nextAuthority: intentValue.nextAuthority,
    decision: intentValue.decision,
    candidate: intentValue.candidate,
    evidence: intentValue.evidence,
    expiresAt: intentValue.expiresAt,
  });
  if (!approvalCheck?.ok) { console.error("Error: continuity-authority-revision-apply refused (AR-PROOF-REJECTED); zero mutation."); return 2; }

  const lock = acquireContinuityLock(dir, parsed.lockToken, deps);
  if (!lock.ok) { console.error(`Error: continuity-authority-revision-apply refused (${lock.code}); zero mutation.`); return 2; }
  try {
    const current = readStateRaw(dir);
    if (current.status !== "ok") { console.error("Error: continuity-authority-revision-apply refused (AR-STATE-UNAVAILABLE); zero mutation."); return 2; }

    // PX0-AC-07: the exact same completed request, replayed -- verified zero-write.
    if (sha256Bytes(current.raw) === requestDoc.postimage.stateSha256) {
      if (current.state?.activeFeature?.id !== intentValue.featureId
        || current.state?.continuity?.revision !== requestDoc.postimage.revision
        || !sameJson(current.state?.continuity?.authority?.prd, requestDoc.postimage.authority?.prd)
        || !sameJson(current.state?.continuity?.authority?.spec, requestDoc.postimage.authority?.spec)) {
        console.error("Error: continuity-authority-revision-apply refused (AR-REPLAY-POSTIMAGE-INVALID); zero mutation.");
        return 2;
      }
      console.log(JSON.stringify({ schema: AUTHORITY_REVISION_APPLY_SCHEMA, status: "replayed", mutated: false, featureId: intentValue.featureId, revision: current.state.continuity.revision, receipt: requestDoc.receipt }, null, 2));
      return 0;
    }

    const pending = loadAuthorityRevisionJournal(dir, deps);
    if (!pending.ok) { console.error(`Error: continuity-authority-revision-apply refused (${pending.code}); run continuity-authority-revision-recover.`); return 2; }
    if (pending.journal !== null) {
      console.error(pending.journal.intentSha256 === requestDoc.intentSha256
        ? "Error: continuity-authority-revision-apply refused (AR-JOURNAL-PENDING); a recovery journal is already retained for this exact revision; run continuity-authority-revision-recover before retrying. Zero new mutation; recovery journal retained."
        : "Error: continuity-authority-revision-apply refused (AR-JOURNAL-CONFLICT); a different revision is already pending; run continuity-authority-revision-recover before retrying. Zero new mutation; recovery journal retained.");
      return 2;
    }

    // Fresh -- closes the TOCTOU window a planner leaves open: re-derive against
    // CURRENT reality using the SAME `updatedAt` the plan fixed, never a fresh clock.
    const proposal = { ...intentValue, schema: AUTHORITY_REVISION_REQUEST_INPUT_SCHEMA };
    const rebuilt = buildAuthorityRevisionPlan(dir, current, proposal, requestDoc.postimage.updatedAt, deps);
    if (!rebuilt.ok || rebuilt.planSha256 !== requestDoc.planSha256 || rebuilt.intentSha256 !== requestDoc.intentSha256) {
      console.error(`Error: continuity-authority-revision-apply refused (${rebuilt.ok ? "AR-REQUEST-STALE" : rebuilt.code}); zero mutation.`);
      return 2;
    }

    const published = publishAuthorityRevisionJournal(dir, {
      intentSha256: rebuilt.intentSha256, planSha256: rebuilt.planSha256,
      preStateSha256: sha256Bytes(current.raw), postStateSha256: sha256Bytes(rebuilt.nextStateBytes),
      postStateBytes: rebuilt.nextStateBytes, expiresAt: intentValue.expiresAt, receipt: rebuilt.receipt,
    }, deps);
    if (!published) { console.error("Error: continuity-authority-revision-apply refused (AR-JOURNAL-PREPARE-FAILED); zero mutation."); return 2; }
    if (deps.afterAuthorityRevisionJournal?.() === false) {
      console.error("Error: continuity-authority-revision-apply interrupted after journal preparation; recovery journal retained.");
      return 2;
    }

    const written = psFacadeOps.atomicWriteContinuityState(dir, rebuilt.nextState, lock, deps);
    if (!written.ok) { console.error(`Error: continuity-authority-revision-apply refused (${written.code}); recovery journal retained.`); return 2; }
    if (deps.afterAuthorityRevisionWrite?.() === false) {
      console.error("Error: continuity-authority-revision-apply interrupted after State write; recovery journal retained.");
      return 2;
    }

    const persisted = readStateRaw(dir);
    if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== sha256Bytes(rebuilt.nextStateBytes) || !sameJson(persisted.state, rebuilt.nextState)) {
      console.error("Error: continuity-authority-revision-apply refused (AR-POSTIMAGE-READBACK); recovery journal retained.");
      return 2;
    }
    const paths = authorityRevisionPrivatePaths(dir, deps);
    if (!retireAuthorityRevisionJournal(paths)) {
      console.error("Error: continuity-authority-revision-apply committed but journal retirement is unresolved; recovery journal retained.");
      return 2;
    }
    console.log(JSON.stringify({ schema: AUTHORITY_REVISION_APPLY_SCHEMA, status: "applied", mutated: true, featureId: intentValue.featureId, revision: persisted.state.continuity.revision, receipt: rebuilt.receipt }, null, 2));
    return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

/**
 * Never re-derives the plan and never re-reads a git candidate -- "must not select a
 * new candidate". Never infers success from the presence/absence of a `.tmp.*` file --
 * "must not infer success from a temporary file" -- it re-reads the CURRENT State file
 * itself and compares its exact bytes to the two values the journal already froze.
 */
function runAuthorityRevisionRecoverCommand(dir, rest, deps) {
  const parsed = parseExactFlags(rest, new Set(["lock-token"]));
  if (!parsed.ok) { console.error("Error: continuity-authority-revision-recover requires exactly --lock-token <token>."); return 2; }
  const lockToken = parsed.value["lock-token"];
  const loaded = loadAuthorityRevisionJournal(dir, deps);
  if (!loaded.ok) { console.error(`Error: continuity-authority-revision-recover refused (${loaded.code}); manual repository inspection is required.`); return 2; }
  if (loaded.journal === null) {
    console.log(JSON.stringify({ schema: AUTHORITY_REVISION_RECOVER_SCHEMA, status: "clean", retained: false }, null, 2));
    return 0;
  }
  const journal = loaded.journal;
  const observedBefore = readStateRaw(dir);
  if (observedBefore.status !== "ok") { console.error("Error: continuity-authority-revision-recover refused (AR-STATE-UNAVAILABLE); recovery journal retained."); return 2; }
  const observedSha256 = sha256Bytes(observedBefore.raw);

  if (observedSha256 === journal.postStateSha256) {
    // Durable stage already reached; only the journal retirement is outstanding.
    const paths = authorityRevisionPrivatePaths(dir, deps);
    if (!retireAuthorityRevisionJournal(paths)) {
      console.error("Error: continuity-authority-revision-recover refused (AR-JOURNAL-RETIREMENT-UNRESOLVED); recovery journal retained.");
      return 2;
    }
    console.log(JSON.stringify({ schema: AUTHORITY_REVISION_RECOVER_SCHEMA, status: "recovered-postimage", retained: false, mutated: false, receipt: journal.receipt }, null, 2));
    return 0;
  }

  if (observedSha256 !== journal.preStateSha256) {
    console.log(JSON.stringify({ schema: AUTHORITY_REVISION_RECOVER_SCHEMA, status: "diverged", retained: true }, null, 2));
    return 2;
  }

  // F3: the expiry decision below (and the journal deletion it can trigger) must not run
  // unlocked -- `-apply` holds this SAME lock across its entire publish-journal -> write-
  // State -> retire-journal sequence, so acquiring it here first is what actually closes
  // the race: a concurrent in-flight `-apply` either still holds the lock (this call fails
  // closed with a lock-contention code, journal retained, no delete) or has already fully
  // finished-or-failed-and-released it (in which case the fresh recheck below observes
  // reality as it now stands). Either way the expiry decision never acts on a stale,
  // unlocked read.
  const lock = acquireContinuityLock(dir, lockToken, deps);
  if (!lock.ok) { console.error(`Error: continuity-authority-revision-recover refused (${lock.code}); recovery journal retained.`); return 2; }
  try {
    const recheck = readStateRaw(dir);
    if (recheck.status !== "ok" || sha256Bytes(recheck.raw) !== journal.preStateSha256) {
      console.error("Error: continuity-authority-revision-recover refused (AR-RECOVERY-PREIMAGE-DRIFT); recovery journal retained.");
      return 2;
    }

    // PX0-AC-06: the ONE fresh binding check recovery performs before completing forward --
    // the frozen intent's own expiry against the injected clock. No candidate re-derivation,
    // no re-check of AR-DECISION-SCOPE or any other buildAuthorityRevisionPlan check. If the
    // decision's approval window has since lapsed, do not complete the write; retire the
    // journal and report a genuine preimage-recovery outcome instead. `expiresAt === null`
    // is F2's legacy-`.v1`-journal sentinel (no expiry was ever frozen for it to check
    // against) -- treated as always still valid, never taking this branch.
    const nowIso = (deps.now ?? (() => new Date().toISOString()))();
    if (journal.expiresAt !== null && !(Date.parse(journal.expiresAt) > Date.parse(nowIso))) {
      const expiredPaths = authorityRevisionPrivatePaths(dir, deps);
      if (!retireAuthorityRevisionJournal(expiredPaths)) {
        console.error("Error: continuity-authority-revision-recover refused (AR-JOURNAL-RETIREMENT-UNRESOLVED); recovery journal retained.");
        return 2;
      }
      // F4/courseDecisionReceipts convention (see buildAuthorityRevisionPlan above):
      // `casOutcome` is the typed, closed enum {applied, stale, conflict, io-error} --
      // "applied" means the CAS write landed (postRevision advanced from preRevision).
      // On THIS branch it never did: State stays exactly at the preimage (no
      // atomicWriteContinuityState call happens here), so echoing the frozen
      // `journal.receipt` unmodified -- whose `casOutcome` was fixed to "applied" at
      // apply-build time under the opposite assumption -- would contradict this same
      // response's own `status: "recovered-preimage"` / `mutated: false`. The frozen
      // journal object itself (and the durable receipt an eventual successful apply/
      // recover would splice into State) is left untouched -- only this one echoed,
      // non-durable CLI response gets a shallow-copied receipt with the outcome
      // corrected to "stale": the decision's approval window aged out before the CAS
      // could complete, which is exactly the courseDecisionReceipts sense of "stale"
      // (an expired precondition, not a concurrent-state "conflict" or an "io-error").
      const staleReceipt = { ...journal.receipt, casOutcome: "stale" };
      console.log(JSON.stringify({ schema: AUTHORITY_REVISION_RECOVER_SCHEMA, status: "recovered-preimage", retained: false, mutated: false, receipt: staleReceipt }, null, 2));
      return 0;
    }

    // Preimage confirmed byte-identical to the frozen journal's own preimage, and the
    // decision's approval window is still valid -- then replays the frozen postimage bytes
    // exactly as journaled. No plan re-derivation, no new candidate.
    let postState;
    try { postState = JSON.parse(Buffer.from(journal.postStateBase64, "base64").toString("utf8")); }
    catch { console.error("Error: continuity-authority-revision-recover refused (AR-JOURNAL); recovery journal retained."); return 2; }

    // F6: the journal's MAC privately seals `postStateBase64`'s own bytes, but the PRD/
    // Spec artifact FILES it references are never sealed by that MAC -- only their frozen
    // digest is, inside `postState.continuity.authority`. Between the interrupted apply
    // that froze this journal and this recovery run completing it forward, those files
    // could have been mutated out-of-band (a stray edit, a checkout, a bug) without
    // touching State at all. Blindly replaying `postState` would then certify a State
    // authority binding that no longer matches what is actually on disk. Same
    // `physicalRebindFile`-based re-validation `buildAuthorityRevisionPlan` performs at
    // build time (AR-NEXT-AUTHORITY-STALE), re-run here fresh, immediately before the
    // write completes -- never trusting the frozen digest alone.
    const postPrd = physicalRebindFile(dir, postState?.continuity?.authority?.prd?.path);
    const postSpec = physicalRebindFile(dir, postState?.continuity?.authority?.spec?.path);
    if (postPrd === null || postSpec === null
      || postPrd.sha256 !== postState?.continuity?.authority?.prd?.sha256
      || postSpec.sha256 !== postState?.continuity?.authority?.spec?.sha256) {
      console.error("Error: continuity-authority-revision-recover refused (AR-RECOVER-ARTIFACT-STALE); recovery journal retained.");
      return 2;
    }

    const written = psFacadeOps.atomicWriteContinuityState(dir, postState, lock, deps);
    if (!written.ok) { console.error(`Error: continuity-authority-revision-recover refused (${written.code}); recovery journal retained.`); return 2; }
    const persisted = readStateRaw(dir);
    if (persisted.status !== "ok" || sha256Bytes(persisted.raw) !== journal.postStateSha256) {
      console.error("Error: continuity-authority-revision-recover refused (AR-POSTIMAGE-READBACK); recovery journal retained.");
      return 2;
    }
    const paths = authorityRevisionPrivatePaths(dir, deps);
    if (!retireAuthorityRevisionJournal(paths)) {
      console.error("Error: continuity-authority-revision-recover committed but journal retirement is unresolved; recovery journal retained.");
      return 2;
    }
    console.log(JSON.stringify({ schema: AUTHORITY_REVISION_RECOVER_SCHEMA, status: "recovered-postimage", retained: false, mutated: true, receipt: journal.receipt }, null, 2));
    return 0;
  } finally { psFacadeOps.releaseContinuityLock(lock); }
}

export function runAuthorityRevisionCommand(sub, rest, deps) {
  const dir = deps.dir;
  const now = deps.now ?? (() => new Date().toISOString());
  const boundDeps = { ...deps, now };
  if (sub === "continuity-authority-revision-plan") return runAuthorityRevisionPlanCommand(dir, rest, boundDeps);
  if (sub === "continuity-authority-revision-recover") return runAuthorityRevisionRecoverCommand(dir, rest, boundDeps);
  return runAuthorityRevisionApplyCommand(dir, rest, boundDeps);
}

// The exact postimage emitted before the reconciliation fence was introduced.
// It is useful only with an authenticated bootstrap journal and a registered
// package whose stale Result digest binds the bytes preceding this suffix.
export const LEGACY_RESULT_BOOTSTRAP_BYTES = Buffer.from('```pipeline-result\n{"courseDecisionIntents":[],"courseDecisionReceipts":[],"decisionBriefs":[],"finalIntegrations":[]}\n```\n', "utf8");

export const LEGACY_RESULT_REPAIR_SCHEMA = "pipeline.continuity-result-legacy-repair-journal.v1";

export function legacyResultPackage(dir, state, prd, spec, observed) {
  const path = `${dirname(prd.path).split(sep).join("/")}/lifecycle.json`;
  const manifest = physicalRebindFile(dir, path);
  if (manifest === null) return null;
  let value;
  try { value = JSON.parse(manifest.bytes.toString("utf8")); } catch { return null; }
  if (value?.feature?.id !== state.activeFeature?.id || !Array.isArray(value.artifacts)) return null;
  const bindings = {};
  for (const kind of ["prd", "spec", "result"]) {
    const entries = value.artifacts.filter((entry) => entry?.class === kind && entry.authority === true);
    if (entries.length !== 1) return null;
    bindings[kind] = entries[0];
  }
  if (bindings.prd.path !== prd.path || bindings.prd.sha256 !== prd.sha256
    || bindings.spec.path !== spec.path || bindings.spec.sha256 !== spec.sha256
    || bindings.result.path !== observed.path) return null;
  const checked = validateFeaturePackage(dir, path);
  const resultIndex = value.artifacts.indexOf(bindings.result);
  if (checked.receipt?.manifestSha256 !== manifest.sha256 || checked.findings.length !== 1
    || checked.findings[0] !== `FTP-ARTIFACT-${resultIndex}: digest does not bind file bytes`) return null;
  return { path, sha256: manifest.sha256, historicalSha256: bindings.result.sha256 };
}

export function observeCanonicalResultBootstrap(dir, relativePath) {
  const observed = physicalRebindFile(dir, relativePath);
  if (observed === null || observed.bytes.byteLength > CONTINUITY_RESULT_MAX_BYTES) return null;
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(observed.bytes); } catch { return null; }
  if (!Buffer.from(text, "utf8").equals(observed.bytes) || text.startsWith("\uFEFF") || text.includes("\r") || !text.endsWith("\n")) return null;
  if (/^```pipeline-result(?:\n|$)/mu.test(text)) return null;
  return { ...observed, root: realpathSync(resolve(dir)), parent: dirname(observed.absolute), historicalBytes: observed.bytes };
}

export function sameBootstrapResultPreimage(left, right) {
  return left !== null && right !== null && left.path === right.path && left.sha256 === right.sha256
    && sameJson(left.identity, right.identity) && left.historicalBytes.equals(right.historicalBytes);
}

export function resultBootstrapEligible(state, prd, spec) {
  const continuity = state?.continuity;
  const lifecycle = derivePlanLifecycle(state, { planSha256: prd.sha256, specSha256: spec.sha256 });
  return Boolean(state?.activeFeature && lifecycle.ok && lifecycle.status === "implementing"
    && validateContinuityState(continuity, state.activeFeature.id).ok
    && continuity.featureId === state.activeFeature.id
    && !isDraftAuthority(continuity)
    && continuity.authority.result === null
    && continuity.queueHead !== null && continuity.queueHead.dispatch === null
    && continuity.blocker === null && continuity.acknowledgedFinal === null
    && continuity.recovery === null && continuity.decisionTxn === null
    && (continuity.closeTransition === null || continuity.closeTransition === undefined)
    && continuity.revision < Number.MAX_SAFE_INTEGER);
}

export function resultBootstrapNextState(state, result, updatedAt) {
  const next = structuredClone(state);
  next.continuity.revision += 1;
  next.continuity.authority.result = result;
  next.continuity.resume = { ...next.continuity.resume, sourceRevision: next.continuity.revision };
  next.updatedAt = updatedAt;
  return next;
}

// A refused registered package names the class, the path and the condition that failed (N29), so the
// operator reads which entry to repair instead of a bare code. `class` is "manifest" for a whole-file
// condition, otherwise the artifact class the bootstrap looked for; `path` is the manifest path for a
// whole-file condition, otherwise the path the bootstrap expected that entry to bind.
const RESULT_BOOTSTRAP_PACKAGE_CONDITIONS = Object.freeze(["manifest-unsafe", "manifest-invalid", "feature-id-mismatch",
  "entry-missing", "entry-duplicate", "authority-false", "path-mismatch", "digest-mismatch"]);

function resultBootstrapPackageRefusal(klass, path, condition) {
  return { ok: false, detail: { class: klass, path, condition } };
}

export function resultBootstrapPackage(dir, state, prd, spec, resultPath) {
  const path = resultBootstrapManifestPath(dir, prd.path, state.activeFeature?.id);
  const manifest = physicalRebindFile(dir, path);
  if (manifest === null) {
    // A missing manifest is the legacy unregistered course. An unsafe present
    // manifest must never be mistaken for that course.
    try { lstatSync(resolve(dir, path)); return resultBootstrapPackageRefusal("manifest", path, "manifest-unsafe"); }
    catch (error) { return error?.code === "ENOENT" ? { ok: true, package: null } : resultBootstrapPackageRefusal("manifest", path, "manifest-unsafe"); }
  }
  const checked = validateFeaturePackage(dir, path);
  if (!checked.ok) return resultBootstrapPackageRefusal("manifest", path, "manifest-invalid");
  if (checked.receipt?.featureId !== state.activeFeature.id) return resultBootstrapPackageRefusal("manifest", path, "feature-id-mismatch");
  let value;
  try { value = JSON.parse(manifest.bytes.toString("utf8")); } catch { return resultBootstrapPackageRefusal("manifest", path, "manifest-invalid"); }
  if (!Array.isArray(value?.artifacts)) return resultBootstrapPackageRefusal("manifest", path, "manifest-invalid");
  let resultAuthorityLift = false;
  for (const [kind, observed] of [["prd", prd], ["spec", spec], ["result", resultPath]]) {
    const ofClass = value.artifacts.filter((entry) => entry.class === kind);
    const authoritative = ofClass.filter((entry) => entry.authority === true);
    if (authoritative.length > 1) return resultBootstrapPackageRefusal(kind, observed.path, "entry-duplicate");
    if (authoritative.length === 1) {
      if (authoritative[0].path !== observed.path) return resultBootstrapPackageRefusal(kind, observed.path, "path-mismatch");
      if (authoritative[0].sha256 !== observed.sha256) return resultBootstrapPackageRefusal(kind, observed.path, "digest-mismatch");
      continue;
    }
    if (ofClass.length === 0) return resultBootstrapPackageRefusal(kind, observed.path, "entry-missing");
    // No authoritative entry. Only the Result may be registered that way: a package from an earlier build can
    // carry it with authority:false. Then it must be the ONLY result-class entry, at the canonical Result path,
    // bound to the observed bytes; the lift of its authority rides the PO-bound reconcile the bootstrap
    // completion already names for the digest move. PRD and Spec stay strict.
    if (kind !== "result") return resultBootstrapPackageRefusal(kind, observed.path, "authority-false");
    if (ofClass.length > 1) return resultBootstrapPackageRefusal(kind, observed.path, "entry-duplicate");
    if (ofClass[0].path !== observed.path) return resultBootstrapPackageRefusal(kind, observed.path, "path-mismatch");
    if (ofClass[0].sha256 !== observed.sha256) return resultBootstrapPackageRefusal(kind, observed.path, "digest-mismatch");
    resultAuthorityLift = true;
  }
  return { ok: true, package: { path, sha256: manifest.sha256, resultSha256: resultPath.sha256, ...(resultAuthorityLift ? { resultAuthorityLift: true } : {}) } };
}

export function resultBootstrapPackageDetailText(detail) {
  return RESULT_BOOTSTRAP_PACKAGE_CONDITIONS.includes(detail?.condition)
    ? ` class=${detail.class} path=${detail.path} condition=${detail.condition}` : "";
}

export function planLegacyResultRepair(dir, state, manifestPath) {
  const authority = state?.continuity?.authority;
  const prd = physicalRebindFile(dir, authority?.prd?.path);
  const spec = physicalRebindFile(dir, authority?.spec?.path);
  const result = physicalRebindFile(dir, authority?.result?.path);
  if (prd === null || spec === null || result === null
    || prd.sha256 !== authority.prd.sha256 || spec.sha256 !== authority.spec.sha256
    || result.sha256 !== authority.result.sha256 || result.path !== resultBootstrapPath(dir, prd.path)
    || state.activeFeature?.planPath !== prd.path
    || !validateContinuityState(state.continuity, state.activeFeature.id).ok
    || derivePlanLifecycle(state, { planSha256: prd.sha256, specSha256: spec.sha256 }).status !== "implementing") return null;
  const registration = legacyResultPackage(dir, state, prd, spec, result);
  const bytes = registration === null ? null : legacyResultRepairObservation(result, registration.historicalSha256);
  if (bytes === null || !bytes.isOld || registration.path !== manifestPath) return null;
  return {
    schema: "pipeline.result-legacy-repair-preview.v1", status: "legacy-repair-preview",
    featureId: state.activeFeature.id, manifest: registration.path, manifestSha256: registration.sha256,
    historicalPrefixSha256: registration.historicalSha256,
    prd: { path: prd.path, sha256: prd.sha256 }, spec: { path: spec.path, sha256: spec.sha256 },
    result: { path: result.path, from: bytes.oldSha256, to: bytes.newSha256 },
    continuityRevision: state.continuity.revision, requiredAuthority: "po",
    approvalKind: "feature-package-reconcile",
  };
}

/**
 * N30 (D210): the PO-bound reconcile approval names the exact subject it signs -- `{ manifest, planSha256, candidate }`
 * under kind `feature-package-reconcile` (the preimage `verifyCriticalHumanProof` recomputes at reconcile time). The
 * completion prints the signing command with that digest and the follow-on reconcile argv, so nobody recomputes the
 * digest from the library by hand. It only renders: it never signs, never creates a proof and never runs either
 * command. The candidate is the current HEAD commit and tree, read the same way the reconcile reads it, so a later
 * commit changes the digest and the printed command has to be taken again from a fresh completion.
 */
export function reconcileSigningRoute(dir, state, manifest, planSha256, deps) {
  const root = realpathSync(resolve(dir));
  const approvalKind = "feature-package-reconcile";
  const placeholders = [
    { flag: "--by", token: "<po-name>", from: "the PO's own name: the operatorLabel the PO recorded for this machine, otherwise supplied by the PO who ran the signing step; never invented by the agent (EL-36)" },
    { flag: "--proof-request", token: "<proof-request>", from: "scratchMirror.request (scratch/critical-feature-package-reconcile-request-<fingerprint>.json, readable by the agent) in the signing step's output, or requestPath (externalPaths.request)" },
    { flag: "--proof-authority", token: "<proof-authority>", from: "scratchMirror.authority (scratch/critical-feature-package-reconcile-authority-<fingerprint>.json) in the signing step's output, or authorityPath (externalPaths.authority)" },
    { flag: "--proof", token: "<proof>", from: "scratchMirror.proof (scratch/critical-feature-package-reconcile-proof-<fingerprint>.json) in the signing step's output, or proofPath (externalPaths.proof)" },
  ];
  const reconcileCommand = {
    executable: process.execPath,
    argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "feature-package-reconcile", "--root", root, "--manifest", manifest, "--plan-sha256", planSha256,
      ...placeholders.flatMap((entry) => [entry.flag, entry.token])],
    placeholders, requiredInputs: ["by", "proof-request", "proof-authority", "proof"], approvalKind, executionBoundary: "host-authorized-wsl",
  };
  const unavailable = (reason) => ({ signatureCommand: null, signatureUnavailable: reason, reconcileCommand });
  let observed;
  try { observed = (deps.gitCandidate ?? defaultGitCandidate)(root); }
  catch (error) { observed = { ok: false, error: error?.message ?? "candidate read failed" }; }
  if (!observed?.ok) return unavailable(`the current candidate identity (commit and tree) could not be read (${observed?.error ?? "unknown"}); once HEAD is readable, rerun the bootstrap plan to get the signing command`);
  const candidate = { commit: observed.commit, tree: observed.tree };
  const featureId = state.activeFeature?.id;
  const plan = state.activeFeature?.planPath;
  const spec = state.continuity?.authority?.spec?.path;
  if (![featureId, plan, spec].every((value) => typeof value === "string" && value.length > 0)) return unavailable("the active feature, its plan path or its Continuity spec binding is missing");
  let subjectSha256; let expiresAt;
  const subject = { manifest, planSha256, candidate };
  try {
    subjectSha256 = criticalActionSubjectSha256({ kind: approvalKind, candidate, subject });
    expiresAt = new Date((Date.parse((deps.now ?? (() => new Date().toISOString()))()) || Date.now()) + 3 * 3_600_000).toISOString();
  } catch (error) { return unavailable(`the subject digest could not be computed (${error?.message ?? "invalid subject"})`); }
  try {
    const rendered = authorizeCriticalActionCommand({ kind: approvalKind, repoRoot: root, featureId, plan, spec, subjectSha256, expiresAt });
    return {
      signatureCommand: {
        ...rendered, kind: approvalKind, subjectSha256, subject, candidate, expiresAt,
        requiresPoApproval: true, executionBoundary: "attended-external-terminal", executed: false,
      },
      reconcileCommand,
    };
  } catch (error) { return unavailable(`the signing command could not be rendered (${error?.message ?? "invalid input"})`); }
}

/** G20-38: the follow-on command for a result-only plan. It carries no proof inputs: the agent runs it as printed. */
export function agentReconcileCommand(dir, manifest, planSha256) {
  return {
    executable: process.execPath,
    argv: [fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), "feature-package-reconcile", "--root", realpathSync(resolve(dir)), "--manifest", manifest, "--plan-sha256", planSha256],
    requiredInputs: [], approvalKind: "feature-package-reconcile", executionBoundary: "host-authorized-wsl",
  };
}

export function publishLegacyResultRepairJournal(paths, key, core) {
  return writePrivateBootstrap(paths.repairJournal, Buffer.from(JSON.stringify({ ...core, mac: bootstrapJournalMac(key, core) }) + "\n", "utf8"));
}

export function legacyResultRepairObservation(observed, historicalSha256) {
  if (observed === null) return null;
  const old = LEGACY_RESULT_BOOTSTRAP_BYTES;
  const fenced = canonicalResultBootstrapBytes();
  const current = observed.bytes;
  const isNew = current.subarray(-fenced.length).equals(fenced);
  const isOld = !isNew && current.subarray(-old.length).equals(old);
  if (!isOld && !isNew) return null;
  const prefix = current.subarray(0, current.length - (isOld ? old.length : fenced.length));
  if (sha256Bytes(prefix) !== historicalSha256) return null;
  let historicalText;
  try { historicalText = new TextDecoder("utf-8", { fatal: true }).decode(prefix); } catch { return null; }
  if (!Buffer.from(historicalText, "utf8").equals(prefix) || historicalText.startsWith("\uFEFF")
    || historicalText.includes("\r") || !historicalText.endsWith("\n")
    || /^```pipeline-result(?:\n|$)/mu.test(historicalText)
    || historicalText.includes(RESULT_RECONCILIATION_FENCE)) return null;
  const oldBytes = Buffer.concat([prefix, old]);
  const newBytes = Buffer.concat([prefix, fenced]);
  if (newBytes.byteLength > CONTINUITY_RESULT_MAX_BYTES) return null;
  return { oldBytes, newBytes, oldSha256: sha256Bytes(oldBytes), newSha256: sha256Bytes(newBytes), isOld };
}

// NVA-R34-BLINDPUSHPATH: `queueAction` (not `nextAction`) -- this is the bare
// "review"/"close" queue-state label the item's own "Three separate
// defects" section named as one of the two non-protocol meanings the field
// `nextAction` used to carry in this file. `nextAction` is reserved
// (`buildInspectNextAction`'s doc comment above) for the ONE structural
// `{kind, executable, argv}`/`{kind: "collect-input", ...}` protocol shape a
// blind driver may follow; this is neither.
export function featureClosureProgress(queueAction) {
  return {
    scope: "feature-closure",
    state: "in-progress",
    queueAction,
    workflowTerminal: false,
  };
}

export const PO_ACK_PLAN_SCHEMA = "pipeline.po-authority-acknowledge-plan.v1";
