#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Check every post-TP-13 registration edit; allow only the exact b7 ordering
 * repair, proven from committed history alone (integration trailer plus
 * byte-derived restoration; no machine-local receipt). */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStrictJson } from "../../plugins/pipeline-core/lib/governance-event.mjs";
import { canonical } from "../../plugins/pipeline-core/lib/po-approval-proof.mjs";
import { evaluateVerifySuiteAppend } from "../../plugins/pipeline-core/lib/verify-suite-append-policy.mjs";
import { parseIntegrationTrailerBlock } from "../../plugins/pipeline-core/lib/commit-message-policy.mjs";

const CONFIG = "project/guard-config.json";
const REGISTRY = "harness/verify-suites.json";
const RECOVERY = "harness/verify-suite-history-recovery.json";
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const RECOVERY_SCHEMA = "pipeline.verify-suite-history-recovery.v1";
const ENTRY_SCHEMA = "pipeline.verify-suite-history-recovery-entry.v1";
const fail = (code, detail = null) => ({ ok: false, code, detail });

function hasTp13(bytes) {
  try {
    const value = parseStrictJson(bytes);
    return Array.isArray(value?.protectedTestPaths)
      && value.protectedTestPaths.some((entry) => entry?.id === "TP-13"
        && entry.pattern === "harness/verify-suites\\.json$");
  } catch { return false; }
}

function parseRegistry(bytes) {
  try {
    const value = parseStrictJson(bytes);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      && Object.keys(value).sort().join("\0") === "schema\0suites"
      && value.schema === "pipeline.verify-suites.v1" && Array.isArray(value.suites)
      ? value : null;
  } catch { return null; }
}

function registryBytes(suites) {
  return JSON.stringify({ schema: "pipeline.verify-suites.v1", suites }, null, 2) + "\n";
}

function exactEntryShape(entry) {
  const keys = [
    "appendedSuiteCount", "defectRegistryBlobOid", "integrationCommit",
    "integrationIntentSha256", "integrationParent", "parentRegistryBlobOid",
    "priorSuiteCount", "schema",
  ].sort().join("\0");
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\0") === keys
    && entry.schema === ENTRY_SCHEMA
    && OID.test(entry.integrationCommit ?? "")
    && OID.test(entry.integrationParent ?? "")
    && SHA256.test(entry.integrationIntentSha256 ?? "")
    && OID.test(entry.parentRegistryBlobOid ?? "")
    && OID.test(entry.defectRegistryBlobOid ?? "")
    && Number.isSafeInteger(entry.priorSuiteCount) && entry.priorSuiteCount > 0
    && Number.isSafeInteger(entry.appendedSuiteCount) && entry.appendedSuiteCount > 0;
}

// D107: one narrow, unsigned-by-design, historical exception kind next to the signed
// b7 one: "a row with a duplicate name/file added by commit X, removed again by commit Y".
// It names both full commit SHAs and four registry digests; nothing is derived from a
// pattern, so no other commit pair can use it and the kind cannot be extended by data.
const DUP_ENTRY_SCHEMA = "pipeline.verify-suite-duplicate-repair-entry.v1";
const DUP_ENTRY_KEYS = [
  "addCommit", "addParent", "addPostimageSha256", "addPreimageSha256", "duplicateFile",
  "duplicateName", "duplicateRowSha256", "owner", "reason", "removeCommit", "removeParent",
  "removePostimageSha256", "removePreimageSha256", "schema", "signed",
].sort().join("\0");
const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");
const fullOid = (value) => /^[a-f0-9]{40}$/u.test(value ?? "");

function exactDuplicateRepairShape(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\0") === DUP_ENTRY_KEYS
    && entry.schema === DUP_ENTRY_SCHEMA
    && [entry.addCommit, entry.addParent, entry.removeCommit, entry.removeParent].every(fullOid)
    && entry.addCommit !== entry.removeCommit
    && [entry.addPreimageSha256, entry.addPostimageSha256, entry.removePreimageSha256,
      entry.removePostimageSha256, entry.duplicateRowSha256].every((value) => SHA256.test(value ?? ""))
    && entry.removePreimageSha256 === entry.addPostimageSha256
    && typeof entry.duplicateName === "string" && entry.duplicateName.length > 0
    && typeof entry.duplicateFile === "string" && entry.duplicateFile.length > 0
    && entry.owner === "Elephant" && entry.signed === false
    && typeof entry.reason === "string" && /unsigned/u.test(entry.reason)
    && /historical/iu.test(entry.reason) && entry.reason.length >= 40;
}

// K143 (Full Verify V3): the third narrow, historical, unsigned exception kind. Commit 91f728f85
// extended the caseCompletion.caseIds lists of existing rows in place (a row rewrite, not an
// insertion) next to one inserted row. The entry names that one commit, its parent and both
// registry digests; the witness derives the rest from bytes: every prior row survives in order,
// byte-identical except that its caseCompletion.caseIds strictly extend (same order, same maxBytes).
const REWRITE_ENTRY_SCHEMA = "pipeline.verify-suite-case-list-extension-entry.v1";
const REWRITES_MAX = 8;
const REWRITE_ENTRY_KEYS =["commit", "owner", "parent", "postimageSha256", "preimageSha256", "reason", "schema", "signed"]
  .sort().join("\0");

function exactRewriteShape(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\0") === REWRITE_ENTRY_KEYS
    && entry.schema === REWRITE_ENTRY_SCHEMA
    && fullOid(entry.commit) && fullOid(entry.parent) && entry.commit !== entry.parent
    && SHA256.test(entry.preimageSha256 ?? "") && SHA256.test(entry.postimageSha256 ?? "")
    && entry.owner === "Elephant" && entry.signed === false
    && typeof entry.reason === "string" && /unsigned/u.test(entry.reason)
    && /historical/iu.test(entry.reason) && entry.reason.length >= 40;
}

function extendsCaseList(before, after) {
  const prior = before?.caseCompletion?.caseIds;
  const next = after?.caseCompletion?.caseIds;
  if (!Array.isArray(prior) || !Array.isArray(next) || next.length <= prior.length
    || !(after.caseCompletion.maxBytes >= before.caseCompletion.maxBytes)) return false;
  let at = 0;
  for (const id of prior) {
    while (at < next.length && next[at] !== id) at += 1;
    if (at === next.length) return false;
    at += 1;
  }
  const { caseIds: _a, maxBytes: _b, ...beforeRest } = before.caseCompletion;
  const { caseIds: _c, maxBytes: _d, ...afterRest } = after.caseCompletion;
  return canonical(beforeRest) === canonical(afterRest);
}

/**
 * The row's pinned invariant only grows: the new text starts with the old text, byte for byte, and appends at least one
 * clause. It is admitted only together with a case-list extension of the same row in the same commit, so the added
 * clause always comes with the cases that pin it. Decision of the Elephant (candidate 19m, w251), named in the held
 * patch notes; like every rewrite it is only admitted through an entry bound to one commit and its bytes.
 */
function appendsInvariant(before, after) {
  const prior = before?.invariantPinned;
  const next = after?.invariantPinned;
  return typeof prior === "string" && typeof next === "string" && next.length > prior.length && next.startsWith(prior);
}

/**
 * A row that had NO case-completion policy gains its first one and is byte-identical otherwise: gate coverage only grows
 * (the same direction as extending a case list). Decision of the Elephant under the PO's 2026-11-04 K143 decision,
 * named as such in the held patch notes; it is still only admitted through an entry bound to one commit and its bytes.
 */
function addsFirstCasePolicy(before, after) {
  if (Object.hasOwn(before ?? {}, "caseCompletion")) return false;
  const next = after?.caseCompletion;
  if (next === null || typeof next !== "object" || !Array.isArray(next.caseIds) || next.caseIds.length === 0
    || !Number.isSafeInteger(next.maxBytes) || next.maxBytes <= 0) return false;
  const { caseCompletion: _policy, ...rest } = after;
  return canonical(rest) === canonical(before);
}

/** Pure witness: digests match the entry and `after` is `before` with in-place case-list extensions (or a first case-completion policy) and insertions only. */
export function evaluateCaseListExtension({ entry, commit, parent, beforeBytes, afterBytes } = {}) {
  if (!exactRewriteShape(entry)) return fail("VSA-REWRITE-SHAPE");
  if (commit !== entry.commit || parent !== entry.parent
    || sha256Hex(beforeBytes) !== entry.preimageSha256 || sha256Hex(afterBytes) !== entry.postimageSha256) {
    return fail("VSA-REWRITE-AUTHORIZATION");
  }
  const before = parseRegistry(beforeBytes);
  const after = parseRegistry(afterBytes);
  if (!before || !after || after.suites.length < before.suites.length) return fail("VSA-REWRITE-SHAPE");
  let at = 0;
  let extended = 0;
  for (const prior of before.suites) {
    const key = canonical(prior);
    while (at < after.suites.length) {
      const row = after.suites[at];
      if (canonical(row) === key) break;
      if (row?.name === prior.name && row?.file === prior.file && extendsCaseList(prior, row)
        && canonical({ ...row, caseCompletion: prior.caseCompletion }) === key) { extended += 1; break; }
      if (row?.name === prior.name && row?.file === prior.file && extendsCaseList(prior, row) && appendsInvariant(prior, row)
        && canonical({ ...row, caseCompletion: prior.caseCompletion, invariantPinned: prior.invariantPinned }) === key) { extended += 1; break; }
      if (row?.name === prior.name && row?.file === prior.file && addsFirstCasePolicy(prior, row)) { extended += 1; break; }
      at += 1;
    }
    if (at === after.suites.length) return fail("VSA-REWRITE-PRIOR-ENTRY-CHANGED");
    at += 1;
  }
  if (extended === 0) return fail("VSA-REWRITE-NO-EXTENSION");
  const names = new Set();
  const files = new Set();
  for (const row of after.suites) {
    if (!validIdentity(row) || names.has(row.name) || files.has(row.file)) return fail("VSA-REWRITE-ENTRY");
    names.add(row.name);
    files.add(row.file);
  }
  return { ok: true, code: "VSA-REWRITE-VERIFIED", extendedRows: extended };
}

// Candidate 33 (Full Verify red, PO decision 2026-11-21 "new exception kind"): the fifth narrow, historical, unsigned
// exception kind, a recorded TEST-FILE MOVE. One commit changed only the `file` of one existing row because the test
// moved with its code. The entry names that commit and its parent, both registry digests, the row name and the old
// and new path; the witness re-derives from bytes that exactly one row differs, that its name and every other field
// are identical, and that the old file is absent and the new file present in that commit's tree.
const MOVE_ENTRY_SCHEMA = "pipeline.verify-suite-test-file-move-entry.v1";
const MOVE_ENTRY_KEYS = ["commit", "name", "newFile", "oldFile", "owner", "parent", "postimageSha256",
  "preimageSha256", "reason", "schema", "signed"].sort().join("\0");
const movePath = (value) => typeof value === "string" && /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/u.test(value)
  && !value.split("/").some((part) => part === "" || part === "." || part === "..");

function exactMoveShape(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\0") === MOVE_ENTRY_KEYS
    && entry.schema === MOVE_ENTRY_SCHEMA
    && fullOid(entry.commit) && fullOid(entry.parent) && entry.commit !== entry.parent
    && SHA256.test(entry.preimageSha256 ?? "") && SHA256.test(entry.postimageSha256 ?? "")
    && typeof entry.name === "string" && entry.name.length > 0
    && movePath(entry.oldFile) && movePath(entry.newFile) && entry.oldFile !== entry.newFile
    && entry.owner === "Elephant" && entry.signed === false
    && typeof entry.reason === "string" && /unsigned/u.test(entry.reason)
    && /historical/iu.test(entry.reason) && entry.reason.length >= 40;
}

/** Pure witness: `after` is `before` with exactly one row's `file` moved from oldFile to newFile, the old file gone and the new one present. */
export function evaluateTestFileMove({ entry, commit, parent, beforeBytes, afterBytes, oldFilePresent, newFilePresent } = {}) {
  if (!exactMoveShape(entry)) return fail("VSA-MOVE-SHAPE");
  if (commit !== entry.commit || parent !== entry.parent
    || sha256Hex(beforeBytes) !== entry.preimageSha256 || sha256Hex(afterBytes) !== entry.postimageSha256) {
    return fail("VSA-MOVE-AUTHORIZATION");
  }
  const before = parseRegistry(beforeBytes);
  const after = parseRegistry(afterBytes);
  if (!before || !after || before.suites.length !== after.suites.length) return fail("VSA-MOVE-SHAPE");
  const changed = before.suites.map((row, index) => (canonical(row) === canonical(after.suites[index]) ? -1 : index))
    .filter((index) => index >= 0);
  if (changed.length !== 1) return fail("VSA-MOVE-ROWS");
  const prior = before.suites[changed[0]];
  const moved = after.suites[changed[0]];
  if (prior?.name !== entry.name || moved?.name !== entry.name || prior?.file !== entry.oldFile
    || moved?.file !== entry.newFile || canonical({ ...prior, file: entry.newFile }) !== canonical(moved)) {
    return fail("VSA-MOVE-ROW-CHANGED");
  }
  const names = new Set();
  const files = new Set();
  for (const row of after.suites) {
    if (!validIdentity(row) || names.has(row.name) || files.has(row.file)) return fail("VSA-MOVE-ENTRY");
    names.add(row.name);
    files.add(row.file);
  }
  if (oldFilePresent !== false || newFilePresent !== true) return fail("VSA-MOVE-FILES");
  return { ok: true, code: "VSA-MOVE-VERIFIED" };
}

// C69 I4 (PO tile 2026-11-28, "enge Ausnahme"): the sixth narrow, historical, unsigned exception kind, a recorded
// IN-PLACE INVARIANT REWRITE. One commit (the C68 wave-7 integration) replaced a middle clause of one row's
// `invariantPinned`, which is not a prefix extension and carries no case-list extension, next to one inserted row. The
// entry names that commit and its parent, both registry digests, the row name and the digests of the old and the new
// invariant text; the witness re-derives from bytes that every prior row survives in order, that exactly one row
// differs, and that it differs only in `invariantPinned`. Nothing is derived from a pattern: no other commit can use it.
const INVREWRITE_ENTRY_SCHEMA = "pipeline.verify-suite-invariant-rewrite-entry.v1";
const INVREWRITE_ENTRY_KEYS = ["commit", "name", "newInvariantSha256", "oldInvariantSha256", "owner", "parent",
  "postimageSha256", "preimageSha256", "reason", "schema", "signed"].sort().join("\0");

function exactInvariantRewriteShape(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && Object.keys(entry).sort().join("\0") === INVREWRITE_ENTRY_KEYS
    && entry.schema === INVREWRITE_ENTRY_SCHEMA
    && fullOid(entry.commit) && fullOid(entry.parent) && entry.commit !== entry.parent
    && SHA256.test(entry.preimageSha256 ?? "") && SHA256.test(entry.postimageSha256 ?? "")
    && SHA256.test(entry.oldInvariantSha256 ?? "") && SHA256.test(entry.newInvariantSha256 ?? "")
    && entry.oldInvariantSha256 !== entry.newInvariantSha256
    && typeof entry.name === "string" && entry.name.length > 0
    && entry.owner === "Elephant" && entry.signed === false
    && typeof entry.reason === "string" && /unsigned/u.test(entry.reason)
    && /historical/iu.test(entry.reason) && /2026-11-28/u.test(entry.reason) && entry.reason.length >= 40;
}

/** Pure witness: `after` is `before` with inserted rows and exactly one row whose only changed field is `invariantPinned`. */
export function evaluateInvariantRewrite({ entry, commit, parent, beforeBytes, afterBytes } = {}) {
  if (!exactInvariantRewriteShape(entry)) return fail("VSA-INVREWRITE-SHAPE");
  if (commit !== entry.commit || parent !== entry.parent
    || sha256Hex(beforeBytes) !== entry.preimageSha256 || sha256Hex(afterBytes) !== entry.postimageSha256) {
    return fail("VSA-INVREWRITE-AUTHORIZATION");
  }
  const before = parseRegistry(beforeBytes);
  const after = parseRegistry(afterBytes);
  if (!before || !after || after.suites.length < before.suites.length) return fail("VSA-INVREWRITE-SHAPE");
  const sameIdentity = (row, prior) => validIdentity(row) && row.name === prior?.name && row.file === prior?.file;
  const changed = [];
  let at = 0;
  for (const prior of before.suites) {
    const key = canonical(prior);
    while (at < after.suites.length && canonical(after.suites[at]) !== key && !sameIdentity(after.suites[at], prior)) at += 1;
    if (at === after.suites.length) return fail("VSA-INVREWRITE-PRIOR-ENTRY-CHANGED");
    if (canonical(after.suites[at]) !== key) changed.push([prior, after.suites[at]]);
    at += 1;
  }
  if (changed.length !== 1) return fail("VSA-INVREWRITE-ROWS");
  const [prior, rewritten] = changed[0];
  if (prior.name !== entry.name || typeof prior.invariantPinned !== "string" || typeof rewritten.invariantPinned !== "string"
    || sha256Hex(prior.invariantPinned) !== entry.oldInvariantSha256
    || sha256Hex(rewritten.invariantPinned) !== entry.newInvariantSha256
    || canonical({ ...rewritten, invariantPinned: prior.invariantPinned }) !== canonical(prior)) {
    return fail("VSA-INVREWRITE-ROW-CHANGED");
  }
  const names = new Set();
  const files = new Set();
  for (const row of after.suites) {
    if (!validIdentity(row) || names.has(row.name) || files.has(row.file)) return fail("VSA-INVREWRITE-ENTRY");
    names.add(row.name);
    files.add(row.file);
  }
  return { ok: true, code: "VSA-INVREWRITE-VERIFIED" };
}

function exactRecoveryShape(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (!keys.includes("entries") || !keys.includes("schema")
    || !keys.every((key) => ["duplicateRepairs", "entries", "invariantRewrites", "rewrites", "schema", "testFileMoves"].includes(key))) return false;
  // C72b R1: a bounded list of recorded in-place invariant rewrites, each bound to its OWN commit, parent, registry digests and row name
  // (distinct commits, never a pattern); a rewrite that is not recorded here stays refused by the history walk.
  if (Object.hasOwn(value, "invariantRewrites")
    && !(Array.isArray(value.invariantRewrites) && value.invariantRewrites.length >= 1 && value.invariantRewrites.length <= REWRITES_MAX
      && value.invariantRewrites.every(exactInvariantRewriteShape)
      && new Set(value.invariantRewrites.map((item) => item.commit)).size === value.invariantRewrites.length)) return false;
  if (Object.hasOwn(value, "testFileMoves")
    && !(Array.isArray(value.testFileMoves) && value.testFileMoves.length === 1 && exactMoveShape(value.testFileMoves[0]))) return false;
  if (Object.hasOwn(value, "duplicateRepairs")
    && !(Array.isArray(value.duplicateRepairs) && value.duplicateRepairs.length === 1
      && exactDuplicateRepairShape(value.duplicateRepairs[0]))) return false;
  // PO decision 2026-11-04: several recorded in-place case-list extensions are admitted, each bound to its OWN commit,
  // parent and both registry digests (a bounded list of distinct commits, never a pattern), listed oldest first.
  if (Object.hasOwn(value, "rewrites")
    && !(Array.isArray(value.rewrites) && value.rewrites.length >= 1 && value.rewrites.length <= REWRITES_MAX
      && value.rewrites.every(exactRewriteShape) && new Set(value.rewrites.map((item) => item.commit)).size === value.rewrites.length)) return false;
  return value.schema === RECOVERY_SCHEMA && Array.isArray(value.entries)
    && value.entries.length === 1 && exactEntryShape(value.entries[0]);
}

function validIdentity(row) {
  return row !== null && typeof row === "object" && !Array.isArray(row)
    && typeof row.name === "string" && row.name.length > 0
    && typeof row.file === "string" && row.file.length > 0;
}

/**
 * Pure witness check. Production passes integrationVerified only after the
 * canonical verifier validates committed policy and the public signed receipt.
 */
export function evaluateSignedHistoryRestoration({
  entry, integrationCommit, integrationParent, parentRegistryBlobOid,
  defectRegistryBlobOid, parentBytes, defectBytes, candidateBytes,
  integrationVerified = false,
} = {}) {
  if (!exactEntryShape(entry) || integrationVerified !== true
    || integrationCommit !== entry.integrationCommit
    || integrationParent !== entry.integrationParent
    || parentRegistryBlobOid !== entry.parentRegistryBlobOid
    || defectRegistryBlobOid !== entry.defectRegistryBlobOid) {
    return fail("VSA-RECOVERY-AUTHORIZATION");
  }
  const parent = parseRegistry(parentBytes);
  const defect = parseRegistry(defectBytes);
  const candidate = parseRegistry(candidateBytes);
  const priorCount = entry.priorSuiteCount;
  const addedCount = entry.appendedSuiteCount;
  if (!parent || !defect || !candidate || parent.suites.length !== priorCount
    || defect.suites.length !== priorCount + addedCount
    || candidate.suites.length < priorCount + addedCount) return fail("VSA-RECOVERY-SHAPE");

  const priorKeys = parent.suites.map(canonical);
  const defectKeys = defect.suites.map(canonical);
  const priorSet = new Set(priorKeys);
  if (priorSet.size !== priorKeys.length || new Set(defectKeys).size !== defectKeys.length) {
    return fail("VSA-RECOVERY-DUPLICATE-ROW");
  }
  const retained = defect.suites.filter((row) => priorSet.has(canonical(row)));
  const additions = defect.suites.filter((row) => !priorSet.has(canonical(row)));
  if (retained.length !== priorCount || additions.length !== addedCount
    || new Set(retained.map(canonical)).size !== priorSet.size
    || priorKeys.every((key, index) => defectKeys[index] === key)) {
    return fail("VSA-RECOVERY-NOT-ORDERING-ONLY");
  }
  if ([...defect.suites, ...candidate.suites].some((row) => !validIdentity(row))) {
    return fail("VSA-RECOVERY-ENTRY");
  }
  const candidateNames = new Set();
  const candidateFiles = new Set();
  for (const row of candidate.suites) {
    if (candidateNames.has(row.name) || candidateFiles.has(row.file)) {
      return fail("VSA-RECOVERY-DUPLICATE-IDENTITY");
    }
    candidateNames.add(row.name);
    candidateFiles.add(row.file);
  }

  const restoredBytes = registryBytes([...parent.suites, ...additions]);
  const restored = parseRegistry(restoredBytes);
  if (!restored || candidate.suites.length < restored.suites.length) {
    return fail("VSA-RECOVERY-CANDIDATE-MISMATCH");
  }
  if (candidate.suites.length === restored.suites.length) {
    if (candidate.suites.some((row, index) => canonical(row) !== canonical(restored.suites[index]))) {
      return fail("VSA-RECOVERY-CANDIDATE-MISMATCH");
    }
  } else {
    // D103: later registrations may be inserted at any position, so the restored
    // registry must survive as an ordered, unchanged subsequence of the candidate
    // (the relaxed append policy), not as its literal prefix.
    const suffix = evaluateVerifySuiteAppend({ beforeBytes: restoredBytes, afterBytes: candidateBytes });
    if (!suffix.ok) {
      return fail(suffix.code === "VSA-PRIOR-ENTRY-CHANGED"
        ? "VSA-RECOVERY-CANDIDATE-MISMATCH" : "VSA-RECOVERY-SUFFIX-NOT-APPEND");
    }
  }
  return {
    ok: true,
    code: "VSA-RECOVERY-VERIFIED",
    restoredBytes,
    priorSuiteCount: priorCount,
    appendedSuiteCount: addedCount,
    futureAppendCount: candidate.suites.length - restored.suites.length,
  };
}

function readRecovery(root, read) {
  try {
    const value = parseStrictJson(read(resolve(root, RECOVERY), "utf8"));
    return exactRecoveryShape(value) ? value.entries[0] : null;
  } catch { return null; }
}

function readDuplicateRepair(root, read) {
  try {
    const value = parseStrictJson(read(resolve(root, RECOVERY), "utf8"));
    return exactRecoveryShape(value) && Object.hasOwn(value, "duplicateRepairs") ? value.duplicateRepairs[0] : null;
  } catch { return null; }
}

/**
 * Pure D107 witness. Everything is derived from the four registry byte strings and
 * the entry: the add step must be an ordinary relaxed-contract insertion plus exactly
 * one row that repeats the name and file of a retained row; the removal step must
 * drop exactly that row and otherwise satisfy the relaxed contract.
 */
export function evaluateDuplicateRepair({
  entry, addCommit, addParent, removeCommit, removeParent,
  addBeforeBytes, addAfterBytes, removeBeforeBytes, removeAfterBytes,
} = {}) {
  const fail = (code) => ({ ok: false, code });
  if (!exactDuplicateRepairShape(entry)) return fail("VSA-DUPREPAIR-SHAPE");
  if (addCommit !== entry.addCommit || addParent !== entry.addParent
    || removeCommit !== entry.removeCommit || removeParent !== entry.removeParent
    || sha256Hex(addBeforeBytes) !== entry.addPreimageSha256 || sha256Hex(addAfterBytes) !== entry.addPostimageSha256
    || sha256Hex(removeBeforeBytes) !== entry.removePreimageSha256 || sha256Hex(removeAfterBytes) !== entry.removePostimageSha256) {
    return fail("VSA-DUPREPAIR-AUTHORIZATION");
  }
  const addBefore = parseRegistry(addBeforeBytes);
  const addAfter = parseRegistry(addAfterBytes);
  const removeBefore = parseRegistry(removeBeforeBytes);
  const removeAfter = parseRegistry(removeAfterBytes);
  if (!addBefore || !addAfter || !removeBefore || !removeAfter) return fail("VSA-DUPREPAIR-SHAPE");
  const isDuplicate = (row) => row?.name === entry.duplicateName && row?.file === entry.duplicateFile
    && sha256Hex(canonical(row)) === entry.duplicateRowSha256;
  if (!addBefore.suites.some((row) => row?.name === entry.duplicateName && row?.file === entry.duplicateFile)) {
    return fail("VSA-DUPREPAIR-NOT-DUPLICATE-ADD");
  }
  const without = (suites, index) => suites.filter((_, position) => position !== index);
  const added = addAfter.suites.map((row, index) => (isDuplicate(row) ? index : -1)).filter((index) => index >= 0)
    .some((index) => evaluateVerifySuiteAppend({ beforeBytes: addBeforeBytes, afterBytes: registryBytes(without(addAfter.suites, index)) }).ok);
  if (!added) return fail("VSA-DUPREPAIR-NOT-DUPLICATE-ADD");
  if (removeAfter.suites.some(isDuplicate)) return fail("VSA-DUPREPAIR-NOT-REMOVAL");
  const removed = removeBefore.suites.map((row, index) => (isDuplicate(row) ? index : -1)).filter((index) => index >= 0)
    .some((index) => evaluateVerifySuiteAppend({ beforeBytes: registryBytes(without(removeBefore.suites, index)), afterBytes: removeAfterBytes }).ok);
  if (!removed) return fail("VSA-DUPREPAIR-NOT-REMOVAL");
  return { ok: true, code: "VSA-DUPREPAIR-VERIFIED" };
}

function readRewrites(root, read) {
  try {
    const value = parseStrictJson(read(resolve(root, RECOVERY), "utf8"));
    return exactRecoveryShape(value) && Object.hasOwn(value, "rewrites") ? value.rewrites : [];
  } catch { return []; }
}

function bindRewrite({ root, run, read, entry }) {
  if (!entry) return null;
  try {
    if (run(["show", "HEAD:" + RECOVERY]) !== read(resolve(root, RECOVERY), "utf8")) return null;
    const line = run(["rev-list", "--parents", "-n", "1", entry.commit]).trim().split(/\s+/u);
    if (line.length !== 2 || line[0] !== entry.commit || line[1] !== entry.parent) return null;
    const beforeBytes = run(["show", entry.parent + ":" + REGISTRY]);
    const afterBytes = run(["show", entry.commit + ":" + REGISTRY]);
    const result = evaluateCaseListExtension({ entry, commit: entry.commit, parent: entry.parent, beforeBytes, afterBytes });
    return result.ok ? { entry, beforeBytes } : null;
  } catch { return null; }
}

function readMoves(root, read) {
  try {
    const value = parseStrictJson(read(resolve(root, RECOVERY), "utf8"));
    return exactRecoveryShape(value) && Object.hasOwn(value, "testFileMoves") ? value.testFileMoves : [];
  } catch { return []; }
}

function bindMove({ root, run, read, entry }) {
  if (!entry) return null;
  try {
    // The entry must be committed and unmodified: a worktree-only edit never unlocks it.
    if (run(["show", "HEAD:" + RECOVERY]) !== read(resolve(root, RECOVERY), "utf8")) return null;
    const line = run(["rev-list", "--parents", "-n", "1", entry.commit]).trim().split(/\s+/u);
    if (line.length !== 2 || line[0] !== entry.commit || line[1] !== entry.parent) return null;
    // A regular file entry of exactly that path in the move commit's own tree.
    const isFile = (path) => /^100(?:644|755) blob [a-f0-9]{40,64}\t/u.test(run(["ls-tree", entry.commit, "--", path]))
      && run(["ls-tree", "--name-only", entry.commit, "--", path]).trim() === path;
    const result = evaluateTestFileMove({
      entry, commit: entry.commit, parent: entry.parent,
      beforeBytes: run(["show", entry.parent + ":" + REGISTRY]), afterBytes: run(["show", entry.commit + ":" + REGISTRY]),
      oldFilePresent: isFile(entry.oldFile), newFilePresent: isFile(entry.newFile),
    });
    return result.ok ? { entry } : null;
  } catch { return null; }
}

function readInvariantRewrites(root, read) {
  try {
    const value = parseStrictJson(read(resolve(root, RECOVERY), "utf8"));
    return exactRecoveryShape(value) && Object.hasOwn(value, "invariantRewrites") ? value.invariantRewrites : [];
  } catch { return []; }
}

function bindInvariantRewrite({ root, run, read, entry }) {
  if (!entry) return null;
  try {
    // The entry must be committed and unmodified: a worktree-only edit never unlocks it.
    if (run(["show", "HEAD:" + RECOVERY]) !== read(resolve(root, RECOVERY), "utf8")) return null;
    const line = run(["rev-list", "--parents", "-n", "1", entry.commit]).trim().split(/\s+/u);
    if (line.length !== 2 || line[0] !== entry.commit || line[1] !== entry.parent) return null;
    const result = evaluateInvariantRewrite({
      entry, commit: entry.commit, parent: entry.parent,
      beforeBytes: run(["show", entry.parent + ":" + REGISTRY]), afterBytes: run(["show", entry.commit + ":" + REGISTRY]),
    });
    return result.ok ? { entry } : null;
  } catch { return null; }
}

function bindDuplicateRepair({ root, run, read, entry }) {
  if (!entry) return null;
  try {
    // The entry must be committed and unmodified: a worktree-only edit never unlocks it.
    if (run(["show", "HEAD:" + RECOVERY]) !== read(resolve(root, RECOVERY), "utf8")) return null;
    const parentOf = (commit) => {
      const line = run(["rev-list", "--parents", "-n", "1", commit]).trim().split(/\s+/u);
      return line.length === 2 && line[0] === commit ? line[1] : null;
    };
    const addParent = parentOf(entry.addCommit);
    const removeParent = parentOf(entry.removeCommit);
    if (addParent === null || removeParent === null) return null;
    const result = evaluateDuplicateRepair({
      entry, addCommit: entry.addCommit, addParent, removeCommit: entry.removeCommit, removeParent,
      addBeforeBytes: run(["show", addParent + ":" + REGISTRY]), addAfterBytes: run(["show", entry.addCommit + ":" + REGISTRY]),
      removeBeforeBytes: run(["show", removeParent + ":" + REGISTRY]), removeAfterBytes: run(["show", entry.removeCommit + ":" + REGISTRY]),
    });
    return result.ok ? { entry } : null;
  } catch { return null; }
}

/**
 * Tracked-evidence witness for the integration commit (PO decision D101).
 * Everything it reads is committed history: the commit's own message trailer
 * must be the canonical signed-package integration trailer naming exactly the
 * intent digest the recovery entry records. That trailer is admitted into
 * history only by the commit-msg boundary after the signed authorization was
 * verified at commit time, so it is the committed trace of that gate. The
 * machine-local, gitignored commit-authorization receipt is deliberately NOT
 * consulted: evidence a check needs must be reachable from a clean clone.
 */
export function integrationTrailerWitness({ entry, message } = {}) {
  if (!exactEntryShape(entry) || typeof message !== "string") return false;
  const trailer = parseIntegrationTrailerBlock(message);
  return trailer.ok === true && trailer.intentSha256 === entry.integrationIntentSha256;
}

function bindRecovery({ root, run, read, candidateBytes, entry }) {
  if (!entry) return null;
  try {
    // The recovery entry itself must be committed and unmodified: a worktree-only
    // edit of the index can never unlock the exception.
    if (run(["show", "HEAD:" + RECOVERY]) !== read(resolve(root, RECOVERY), "utf8")) return null;
    const ancestry = run(["rev-list", "--parents", "-n", "1", entry.integrationCommit])
      .trim().split(/\s+/u);
    if (ancestry.length !== 2 || ancestry[0] !== entry.integrationCommit
      || ancestry[1] !== entry.integrationParent) return null;
    const parentBlob = run(["rev-parse", entry.integrationParent + ":" + REGISTRY]).trim();
    const defectBlob = run(["rev-parse", entry.integrationCommit + ":" + REGISTRY]).trim();
    if (parentBlob !== entry.parentRegistryBlobOid || defectBlob !== entry.defectRegistryBlobOid) return null;
    const parentBytes = run(["show", entry.integrationParent + ":" + REGISTRY]);
    const defectBytes = run(["show", entry.integrationCommit + ":" + REGISTRY]);
    const witnessed = integrationTrailerWitness({
      entry, message: run(["show", "-s", "--format=%B", entry.integrationCommit]),
    });
    const result = evaluateSignedHistoryRestoration({
      entry, integrationCommit: entry.integrationCommit, integrationParent: ancestry[1],
      parentRegistryBlobOid: parentBlob, defectRegistryBlobOid: defectBlob,
      parentBytes, defectBytes, candidateBytes, integrationVerified: witnessed,
    });
    return result.ok ? { entry, parentBytes, defectBytes, ...result } : null;
  } catch { return null; }
}

/** Check all first-parent registry edits, then the committed-to-worktree delta. */
export function checkVerifySuiteAppend({ rootDir, git = null, read = readFileSync } = {}) {
  if (typeof rootDir !== "string") return fail("VSA-ROOT");
  const root = resolve(rootDir);
  const run = git ?? ((args) => execFileSync("git", ["-C", root, ...args],
    { encoding: "utf8", timeout: 10000, stdio: ["ignore", "pipe", "ignore"] }));
  const show = (revision, path) => run(["show", revision + ":" + path]);
  try {
    const currentConfig = read(resolve(root, CONFIG), "utf8");
    if (!hasTp13(currentConfig)) return fail("VSA-TP13-ABSENT");
    const head = run(["rev-parse", "--verify", "HEAD^{commit}"]).trim();
    if (!OID.test(head)) return fail("VSA-HEAD");
    const worktree = read(resolve(root, REGISTRY), "utf8");
    const entry = readRecovery(root, read);
    const rewrites = readRewrites(root, read).map((item) => bindRewrite({ root, run, read, entry: item })).filter(Boolean);
    const moves = readMoves(root, read).map((item) => bindMove({ root, run, read, entry: item })).filter(Boolean);
    // All-or-nothing: one recorded entry that does not bind to its commit and bytes voids the whole list (a broken recording admits nothing).
    const boundInvariantRewrites = readInvariantRewrites(root, read).map((item) => bindInvariantRewrite({ root, run, read, entry: item }));
    const invariantRewrites = boundInvariantRewrites.every(Boolean) ? boundInvariantRewrites : [];
    // The b7 restoration is proven against the registry state just before the FIRST (oldest) recorded in-place
    // case-list extension when one is recorded; every commit after it is checked by the walk below.
    const recovery = bindRecovery({ root, run, read, candidateBytes: rewrites.length > 0 ? rewrites[0].beforeBytes : worktree, entry });
    const configCommits = run(["log", "--first-parent", "--reverse", "--format=%H", "--", CONFIG])
      .trim().split("\n").filter(Boolean);
    let introduction = null;
    for (const commit of configCommits) {
      if (!OID.test(commit)) return fail("VSA-HISTORY-SHAPE");
      if (hasTp13(show(commit, CONFIG))) { introduction = commit; break; }
    }
    if (introduction === null) {
      const before = show(head, REGISTRY);
      if (before === worktree) return { ok: true, code: "VSA-UNCOMMITTED-INTRODUCTION", checked: 0, appended: 0 };
      const result = evaluateVerifySuiteAppend({ beforeBytes: before, afterBytes: worktree });
      if (result.ok) return { ok: true, code: "VSA-UNCOMMITTED-INTRODUCTION", checked: 1, appended: result.appended };
      if (recovery?.ok && before === recovery.defectBytes && worktree === recovery.restoredBytes) {
        return { ok: true, code: "VSA-UNCOMMITTED-RECORDED-RESTORATION", checked: 1, appended: recovery.appendedSuiteCount };
      }
      return fail(result.code, "uncommitted TP-13 registration postimage");
    }
    const commits = run(["rev-list", "--first-parent", "--reverse",
      introduction + "^.." + head, "--", REGISTRY]).trim().split("\n").filter(Boolean);
    let checked = 0;
    let integrationWitnessSeen = false;
    const dup = bindDuplicateRepair({ root, run, read, entry: readDuplicateRepair(root, read) });
    let dupAddSeen = false;
    let dupRemoveSeen = false;
    for (const commit of commits) {
      if (!OID.test(commit)) return fail("VSA-HISTORY-SHAPE");
      const before = show(commit + "^", REGISTRY);
      const after = show(commit, REGISTRY);
      const result = evaluateVerifySuiteAppend({ beforeBytes: before, afterBytes: after });
      // D103: the integration commit itself may now satisfy the relaxed contract (rows
      // were inserted, not changed); the witness must be seen either way so that the
      // one defect-to-restoration transition after it stays recognised.
      if (recovery?.ok && commit === recovery.entry.integrationCommit
        && before === recovery.parentBytes && after === recovery.defectBytes) {
        integrationWitnessSeen = true;
      } else if (!result.ok) {
        if (recovery?.ok && integrationWitnessSeen
          && before === recovery.defectBytes && after === recovery.restoredBytes) {
          // This is the one exact defect-to-restoration transition. Any other
          // historical failure remains subject to the original prefix policy.
        } else if (rewrites.some((item) => commit === item.entry.commit
          && sha256Hex(before) === item.entry.preimageSha256 && sha256Hex(after) === item.entry.postimageSha256)) {
          // A recorded in-place case-list extension (bound to this commit and its bytes).
        } else if (moves.some((item) => commit === item.entry.commit
          && sha256Hex(before) === item.entry.preimageSha256 && sha256Hex(after) === item.entry.postimageSha256)) {
          // A recorded test-file move: one row's file moved with its code (bound to this commit, its bytes and its tree).
        } else if (invariantRewrites.some((item) => commit === item.entry.commit
          && sha256Hex(before) === item.entry.preimageSha256 && sha256Hex(after) === item.entry.postimageSha256)) {
          // A recorded in-place invariant rewrite of one row (bound to this commit and its bytes; C69 I4).
        } else if (dup && !dupAddSeen && commit === dup.entry.addCommit
          && sha256Hex(before) === dup.entry.addPreimageSha256 && sha256Hex(after) === dup.entry.addPostimageSha256) {
          dupAddSeen = true;
        } else if (dup && dupAddSeen && !dupRemoveSeen && commit === dup.entry.removeCommit
          && sha256Hex(before) === dup.entry.removePreimageSha256 && sha256Hex(after) === dup.entry.removePostimageSha256) {
          dupRemoveSeen = true;
        } else {
          return fail(result.code, commit);
        }
      }
      checked += 1;
    }
    if (dupAddSeen && !dupRemoveSeen) return fail("VSA-DUPREPAIR-INCOMPLETE", dup.entry.removeCommit);
    const committed = show(head, REGISTRY);
    if (committed !== worktree) {
      const result = evaluateVerifySuiteAppend({ beforeBytes: committed, afterBytes: worktree });
      if (!result.ok && !(recovery?.ok && integrationWitnessSeen
        && committed === recovery.defectBytes)) return fail(result.code, "worktree");
      checked += 1;
    }
    return {
      ok: true,
      code: recovery?.ok ? "VSA-HISTORY-APPEND-ONLY-RECORDED-RESTORATION"
        : dupRemoveSeen ? "VSA-HISTORY-APPEND-ONLY-RECORDED-DUPLICATE-REPAIR" : "VSA-HISTORY-APPEND-ONLY",
      checked,
    };
  } catch (error) {
    return fail("VSA-UNAVAILABLE", error?.code ?? error?.message ?? "unknown");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkVerifySuiteAppend({ rootDir: resolve(fileURLToPath(new URL("../..", import.meta.url))) });
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.ok) process.exitCode = 1;
}
