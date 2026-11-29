// SPDX-License-Identifier: SUL-1.0
/**
 * C70-A3: the READ-ONLY half of the resume-hint receipt state.
 *
 * `lib/pipeline-owned-files.mjs` (a never-liftable kernel path) needs to ask whether a consumption receipt
 * matches the current resume-hint card. The writer, `lib/resume-hint.mjs`, is not a kernel path and must not
 * become one, so everything that question needs lives here and imports no write function: only the READ
 * functions of `node:fs`, the read-only `git rev-parse` of `resolvePrivateStateDir`, and `successful-spawn`.
 *
 * `resume-hint.mjs` imports these names and re-exports them under the same names. The one behaviour that
 * stays on the writer side is the promotion of a staged pre-git card digest into the private state
 * directory (`readResumeHintCardDigest`); here the same record is read without it.
 */
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";

export const RESUME_HINT_PATH = "project/resume-hint.json";
export const CARD_DIGEST_RECORD_SCHEMA = "pipeline.resume-hint-card-digest.v1";
export const CONSUMPTION_RECEIPT_SCHEMA = "pipeline.consumption-receipt.v1";
export const STAGED_CARD_DIGEST_DIR = "scratch";
export const STAGED_CARD_DIGEST_FILE = ".resume-hint-card-digest.json";
const SHA256 = /^[a-f0-9]{64}$/;

function validTimestamp(value) { return typeof value === "string" && Number.isFinite(Date.parse(value)); }

/**
 * `.git/agent-pipeline/resume-hint` -- pipeline-owned private state, never the tracked
 * project tree, never `scratch/`. Resolved via the real git common directory so a receipt
 * written from one worktree is visible from a sibling worktree sharing the same object
 * database (the same reason `.git/agent-pipeline/human-guard-overrides/` uses this
 * resolution elsewhere in this plugin). Returns null, never throws, when no usable git
 * directory can be found -- every caller below treats that as "cannot persist here" rather
 * than a fatal error, so a project with no `.git` yet does not lose its ability to capture
 * or inspect a resume hint over this.
 */
export function resolvePrivateStateDir(rootDir, { spawnSyncFn = spawnSync } = {}) {
  let common = null;
  try {
    const result = spawnSyncFn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: rootDir, encoding: "utf8", shell: false, timeout: 5000 });
    if (isSuccessfulSpawn(result) && String(result.stdout || "").trim()) common = String(result.stdout).trim();
  } catch { /* fall through to the plain .git fallback below */ }
  if (!common) {
    const fallback = join(rootDir, ".git");
    if (existsSync(fallback)) common = fallback;
  }
  if (!common) return null;
  try {
    const real = realpathSync(common);
    const info = lstatSync(real);
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
    return join(real, "agent-pipeline", "resume-hint");
  } catch { return null; }
}

export function readJsonRecord(path, fs) {
  try {
    if (!fs.existsSync(path)) return null;
    if (!fs.lstatSync(path).isFile()) return null;
    return JSON.parse(fs.readFileSync(path, "utf8"));
  } catch { return null; }
}

function normalizedStagedRecord(stagedPath, fs) {
  const staged = readJsonRecord(stagedPath, fs);
  if (!staged || staged.schema !== CARD_DIGEST_RECORD_SCHEMA || !SHA256.test(staged.cardDigest) || !validTimestamp(staged.recordedAt)) return null;
  return { schema: CARD_DIGEST_RECORD_SCHEMA, cardDigest: staged.cardDigest, recordedAt: staged.recordedAt };
}

/**
 * The card-digest record `capture` stored, read without writing anything, plus where it came from:
 * `source` is "private" (the record under the private state directory), "staged" (the pre-git digest
 * under `scratch/`) and `dir` the private state directory or null. A caller that holds write functions
 * (`readResumeHintCardDigest`) uses `source === "staged" && dir !== null` to promote; this module never does.
 * Returns null, never throws, when there is no valid record.
 */
export function readResumeHintCardDigestWithSource({
  rootDir, fs = { existsSync, lstatSync, readFileSync }, spawnSyncFn = spawnSync,
} = {}) {
  const dir = resolvePrivateStateDir(rootDir, { spawnSyncFn });
  const stagedPath = join(rootDir, STAGED_CARD_DIGEST_DIR, STAGED_CARD_DIGEST_FILE);
  if (dir !== null) {
    const privatePath = join(dir, "card-digest.json");
    let hasPrivate = false;
    try { hasPrivate = fs.existsSync(privatePath); } catch { hasPrivate = false; }
    if (hasPrivate) {
      const record = readJsonRecord(privatePath, fs);
      if (!record || record.schema !== CARD_DIGEST_RECORD_SCHEMA || typeof record.cardDigest !== "string") return null;
      return { record, source: "private", dir };
    }
    const normalized = normalizedStagedRecord(stagedPath, fs);
    return normalized === null ? null : { record: normalized, source: "staged", dir };
  }
  const normalized = normalizedStagedRecord(stagedPath, fs);
  return normalized === null ? null : { record: normalized, source: "staged", dir: null };
}

/** The same record `readResumeHintCardDigest` returns, without its promotion of a staged digest. Never throws. */
export function readResumeHintCardDigestReadOnly(options = {}) {
  return readResumeHintCardDigestWithSource(options)?.record ?? null;
}

/**
 * NVA-CF-RESUMECHECKANYSESSION: the any-session variant of `queryResumeHintConsumption()`
 * (in `resume-hint.mjs`), for a caller (a batch `verify.mjs`-style check, the clean-tree check of the
 * signing ceremony) that has no live session identity to supply. Answers a mechanical question: does ANY
 * recorded consumption receipt, from any session, match the currently recorded card digest? Exactly three
 * outcomes:
 *   - "no-card": no card was ever captured (or the capture-time digest record is gone).
 *   - "found": at least one receipt under `consumption-receipts/` matches the current digest.
 *     `sessionId` is the FIRST matching receipt's own `sessionId` field, for diagnostic value
 *     only -- it is never used to gate anything. `receiptCount` is the number of receipt files
 *     inspected (valid or not) up to and including the match.
 *   - "not-found": a digest is recorded but nothing under `consumption-receipts/` matches it,
 *     including when the directory does not exist at all or is empty. `receiptCount` is the
 *     total number of receipt files inspected (valid or not).
 * A corrupt or unreadable individual receipt file is skipped, never thrown -- the same
 * discipline `readJsonRecord()` already applies.
 */
export function anyResumeHintConsumptionReceipt({
  rootDir, fs = { existsSync, lstatSync, readFileSync, readdirSync }, spawnSyncFn = spawnSync,
} = {}) {
  const cardRecord = readResumeHintCardDigestReadOnly({ rootDir, fs, spawnSyncFn });
  if (cardRecord === null) return { outcome: "no-card" };
  const dir = resolvePrivateStateDir(rootDir, { spawnSyncFn });
  const receiptsDir = dir === null ? null : join(dir, "consumption-receipts");
  let filenames = [];
  if (receiptsDir !== null) {
    try { filenames = fs.readdirSync(receiptsDir); } catch { filenames = []; }
  }
  let receiptCount = 0;
  for (const filename of filenames) {
    const receipt = readJsonRecord(join(receiptsDir, filename), fs);
    receiptCount += 1;
    if (receipt && receipt.schema === CONSUMPTION_RECEIPT_SCHEMA && typeof receipt.cardDigest === "string"
      && receipt.cardDigest === cardRecord.cardDigest) {
      return { outcome: "found", cardDigest: cardRecord.cardDigest, sessionId: receipt.sessionId, receiptCount };
    }
  }
  return { outcome: "not-found", cardDigest: cardRecord.cardDigest, receiptCount };
}
