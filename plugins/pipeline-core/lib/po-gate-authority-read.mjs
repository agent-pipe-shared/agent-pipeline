// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { constants, existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix as posixPath, relative, resolve, sep } from "node:path";
import { parseYaml } from "./yaml-lite.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { windowsDriveLetterIdentity, windowsNotationCandidate } from "./repository-path-identity.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { readAuthoritySeal } from "./authority-seal-reader.mjs";
import { LEGACY_MANIFEST, LEGACY_STATE, NEUTRAL_MANIFEST, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority-read.mjs";
import { ACKNOWLEDGEMENT_REPAIR, ENCODING_REPAIR, LANGUAGE_REPAIR, PO_GATE_AUTHORITY_EVIDENCE_SCHEMA, PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA, PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH, PO_GATE_PROFILE_RECEIPT_SCHEMA, PO_GATE_PROFILE_SOURCE, PRD_ACKNOWLEDGEMENT_MARKER, PRD_LANGUAGE_MARKER, PRD_NAME, PRD_REPAIR, PROFILE_REPAIR, RECEIPT_KEYS, SHA256, SNAPSHOT_REPAIR, SPEC_MARKER_MISSING_REPAIR, SPEC_REPAIR, SUPPORTED_LANGUAGES, TECHNICAL_SPEC_MARKER, assertPhysicalDirectory, decodeUtf8, fail, hasExactKeys, isCanonicalIso, isPlainObject, normalizeAbsolute, normalizeRepositoryPath, physicalPath, sha256 } from "./po-gate-authority-read-support.mjs";

export { PO_GATE_AUTHORITY_EVIDENCE_SCHEMA, PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA, PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER, PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH, PO_GATE_PROFILE_RECEIPT_SCHEMA, PRD_ACKNOWLEDGEMENT_MARKER, PRD_LANGUAGE_MARKER, PROFILE_REPAIR, SHA256, TECHNICAL_SPEC_MARKER, fail, isCanonicalIso, normalizeAbsolute, normalizeRepositoryPath, sha256 } from "./po-gate-authority-read-support.mjs";

export function readPhysicalFile(root, relativePath) {
  const path = physicalPath(root, relativePath, "file");
  {
    const before = lstatSync(path);
    if (before.isSymbolicLink() || !before.isFile()) throw new Error("regular file required");
    const bytes = readFileSync(path, { flag: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) });
    const after = lstatSync(path);
    const lexicalAfter = lstatSync(path);
    if (
      lexicalAfter.isSymbolicLink()
      || !lexicalAfter.isFile()
      || before.dev !== after.dev
      || before.ino !== after.ino
      || before.mode !== after.mode
      || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs
      || after.dev !== lexicalAfter.dev
      || after.ino !== lexicalAfter.ino
      || realpathSync(path) !== path
    ) throw new Error("file identity changed during read");
    return bytes;
  }
}

export function configuredLanguage(sourceBytes, runtimeBytes) {
  try {
    const source = parseYaml(decodeUtf8(sourceBytes));
    const runtime = parseYaml(decodeUtf8(runtimeBytes));
    const sourceLanguage = source?.language?.human_facing;
    const runtimeLanguage = runtime?.language?.human_facing;
    if (!SUPPORTED_LANGUAGES.has(sourceLanguage) || !SUPPORTED_LANGUAGES.has(runtimeLanguage)) return null;
    if (sourceLanguage !== runtimeLanguage) return null;
    return sourceLanguage;
  } catch {
    return null;
  }
}

/**
 * Fold the WSL2 default-automount `/mnt/<drive>/...` spelling and the native
 * Windows `<DRIVE>:\...` spelling of the SAME physical NTFS directory into
 * one canonical, lower-cased identity string before it is ever hashed. A
 * bare separator/case rewrite is not enough on its own -- WSL's mount prefix
 * has no Windows-side counterpart to rewrite against unless it is
 * recognized specifically (confirmed empirically, NVA-FINGERPRINT-1:
 * neither spelling is literally the other with only `/` swapped for `\`).
 * NTFS and the WSL DrvFs bridge over it are both case-insensitive, so
 * lower-casing is safe -- but ONLY once a path is recognized as belonging to
 * that drive-letter world: a plain POSIX path outside it (`/home/user/repo`)
 * can be a genuinely different physical directory from a same-string
 * different-case sibling on a real case-sensitive filesystem, so it is left
 * byte-for-byte, never folded. `path.win32`/`path.posix` are used
 * explicitly rather than the platform-bound default `node:path` import this
 * file otherwise uses: the two spellings of one physical path must
 * canonicalize to the SAME key no matter which OS the deriving process
 * happens to be running on -- a WSL-mode process and a native-Windows-mode
 * process must each recognize BOTH spellings, not only their own host's
 * native one, or nothing here would ever collapse.
 */
// NVA-PATHIDENT-1: the two shared decisions (is this Windows notation, and what is
// its canonical identity) now live in lib/repository-path-identity.mjs, which is the
// single definition across this module, codex-onboarding-runtime.mjs and
// guard-maintenance-window.mjs. What stays here is exactly what was never shared:
// this caller's stricter contract -- it validates its input and returns `null` on any
// path it cannot canonicalize, where the other two fall back to the string itself.
// Merging those fallbacks into one function would have changed one caller's
// fingerprints, which is the silent divergence the extraction exists to end.
export function canonicalRepositoryPathIdentity(path) {
  if (typeof path !== "string" || path.length === 0 || path.includes("\0")) return null;
  const candidate = windowsNotationCandidate(path);
  if (candidate !== null) return windowsDriveLetterIdentity(candidate);
  if (!posixPath.isAbsolute(path)) return null;
  const resolved = posixPath.resolve(path);
  return resolved === path ? resolved : null;
}

/**
 * Local fingerprint. Its path inputs are hashed and never returned as
 * evidence. The hash tag is deliberately kept at `v1`: for a path outside
 * the WSL-mount/Windows-drive-letter world (the common case -- a plain
 * Linux or macOS checkout), `canonicalRepositoryPathIdentity` returns
 * byte-for-byte what `normalizeAbsolute` already produced, so this fix
 * requires no migration at all for that majority case -- confirmed by test
 * ("a plain POSIX path is unaffected"). Only a path recognized as one of
 * the two folded notations changes value versus before, by construction,
 * since collapsing that boundary is the entire point.
 */
export function derivePoGateRepositoryFingerprint({ gitCommonDir, primaryRoot }) {
  const common = canonicalRepositoryPathIdentity(gitCommonDir);
  const primary = canonicalRepositoryPathIdentity(primaryRoot);
  if (common === null || primary === null) throw new TypeError("canonical absolute roots are required");
  return sha256(`pipeline.po-gate.repository.v1\0${common}\0${primary}`);
}

/**
 * The pre-NVA-FINGERPRINT-1 formula, kept verbatim (raw `normalizeAbsolute`
 * output, no cross-notation folding) so a receipt a previous pipeline
 * version already published under it can still be recognized -- read-only
 * lookback, never a write. `poGateReceiptFingerprintMatches` is the only
 * intended caller.
 */
export function derivePoGateRepositoryFingerprintLegacy({ gitCommonDir, primaryRoot }) {
  const common = normalizeAbsolute(gitCommonDir);
  const primary = normalizeAbsolute(primaryRoot);
  if (common === null || primary === null) throw new TypeError("canonical absolute roots are required");
  return sha256(`pipeline.po-gate.repository.v1\0${common}\0${primary}`);
}

/**
 * True when a stored `receiptFingerprint` binds `{ gitCommonDir, primaryRoot
 * }` under the current formula OR the pre-fix one -- a receipt published by
 * older code (same or a differently-notated access path) is still found,
 * never silently orphaned. The next fresh receipt publish naturally moves a
 * repository onto the current formula; this function never writes.
 */
export function poGateReceiptFingerprintMatches({ receiptFingerprint, gitCommonDir, primaryRoot }) {
  if (typeof receiptFingerprint !== "string") return false;
  let current = null;
  let legacy = null;
  try { current = derivePoGateRepositoryFingerprint({ gitCommonDir, primaryRoot }); } catch { /* handled below */ }
  try { legacy = derivePoGateRepositoryFingerprintLegacy({ gitCommonDir, primaryRoot }); } catch { /* handled below */ }
  return receiptFingerprint === current || receiptFingerprint === legacy;
}

export function poGateProfileReceiptPath(gitCommonDir) {
  const common = normalizeAbsolute(gitCommonDir);
  if (common === null) throw new TypeError("canonical Git common directory is required");
  return join(common, PO_GATE_PROFILE_RECEIPT_RELATIVE_PATH);
}

export function validatePoGateProfileReceipt(receipt) {
  if (!hasExactKeys(receipt, RECEIPT_KEYS)) return false;
  return receipt.schema === PO_GATE_PROFILE_RECEIPT_SCHEMA
    && SHA256.test(receipt.repositoryFingerprint)
    && normalizeAbsolute(receipt.canonicalPrimaryRoot) !== null
    && SHA256.test(receipt.sourceSha256)
    && SHA256.test(receipt.runtimeSha256)
    && SUPPORTED_LANGUAGES.has(receipt.humanFacing)
    && isCanonicalIso(receipt.updatedAt);
}

export function serializePoGateProfileReceipt(receipt) {
  if (!validatePoGateProfileReceipt(receipt)) throw new TypeError("invalid PO-gate profile receipt");
  const ordered = Object.fromEntries(RECEIPT_KEYS.map((key) => [key, receipt[key]]));
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * Git (including Git for Windows) always emits worktree porcelain roots with
 * `/` separators, even on win32. Canonicalize only that fixed separator
 * convention before the strict absolute-path check; never relax the check
 * itself, and leave POSIX platforms byte-for-byte unchanged.
 */
function gitWorktreeRootCandidate(root) {
  return process.platform === "win32" ? root.replaceAll("/", sep) : root;
}

/**
 * Parse `git worktree list --porcelain -z` without exposing paths in errors.
 * A record may carry a `prunable <reason>` field when Git itself has already
 * determined the registration's working directory no longer exists (the
 * reason text is Git's own and is not a stable contract -- only the field's
 * presence is the signal). Surface that as `prunable: boolean` on the entry;
 * never drop the entry or fail the parse over it.
 */
export function parseGitWorktreeList(raw) {
  if (typeof raw !== "string" || !raw.endsWith("\0")) return null;
  const records = raw.split("\0\0").filter((record) => record.length > 0);
  const entries = [];
  for (const record of records) {
    const fields = record.split("\0").filter(Boolean);
    if (!fields[0]?.startsWith("worktree ")) return null;
    const root = fields[0].slice("worktree ".length);
    if (normalizeAbsolute(gitWorktreeRootCandidate(root)) === null) return null;
    const head = fields.find((field) => field.startsWith("HEAD "))?.slice(5);
    const branch = fields.find((field) => field.startsWith("branch "))?.slice(7) ?? null;
    const detached = fields.includes("detached");
    const prunable = fields.some((field) => field.startsWith("prunable "));
    if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(head ?? "") || (branch === null) === !detached) return null;
    entries.push({ root, head, branch, detached, prunable });
  }
  if (entries.length === 0 || new Set(entries.map(({ root }) => root)).size !== entries.length) return null;
  return entries;
}

export function selectPrimaryWorktree(entries) {
  return Array.isArray(entries) && entries.length > 0 ? entries[0] : null;
}

export function isSuccessfulGitEpermObservation(result) {
  return result?.status === 0
    && result?.error?.code === "EPERM"
    && typeof result.stdout === "string";
}

function gitObservation(root, args, spawn = spawnSync) {
  const result = spawn("git", args, {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  if (result.status !== 0 || (result.error && !isSuccessfulGitEpermObservation(result)) || typeof result.stdout !== "string") {
    throw new Error("Git topology unavailable");
  }
  return result.stdout;
}

/** Resolve the current/common/primary topology without trusting launch-directory aliases. */
export function resolvePoGateRepositoryTopology(repoRoot, deps = {}) {
  const start = assertPhysicalDirectory(realpathSync(resolve(repoRoot)));
  const observedRoot = assertPhysicalDirectory(realpathSync(gitObservation(start, ["rev-parse", "--show-toplevel"], deps.spawn).trim()));
  // `start` is derived from the caller's (possibly mis-cased) current working
  // directory; plain `realpathSync` on Windows preserves whatever casing it is
  // given rather than normalizing to the filesystem's on-disk canonical
  // casing, while Git's own `--show-toplevel` output already resolves to that
  // disk-canonical casing regardless of the cwd casing it was invoked with.
  // Re-derive both sides through the native OS realpath immediately before
  // comparing (never before -- `start`/`observedRoot` themselves, and every
  // value returned below, must stay byte-identical to today) so a same-directory
  // case mismatch is corrected without ever treating two genuinely different
  // physical directories as equal: `realpathSync.native` only normalizes the
  // casing of a path that already resolves to one real directory, and is a
  // no-op on case-sensitive/POSIX filesystems.
  if (realpathSync.native(observedRoot) !== realpathSync.native(start)) throw new Error("repository root mismatch");
  const commonRaw = gitObservation(start, ["rev-parse", "--path-format=absolute", "--git-common-dir"], deps.spawn).trim();
  const gitCommonDir = assertPhysicalDirectory(realpathSync(isAbsolute(commonRaw) ? commonRaw : resolve(start, commonRaw)));
  const worktrees = parseGitWorktreeList(gitObservation(start, ["worktree", "list", "--porcelain", "-z"], deps.spawn));
  const primary = selectPrimaryWorktree(worktrees);
  if (worktrees === null || primary === null) throw new Error("Git worktree topology unavailable");
  // Exclude registrations Git itself has already marked `prunable` (their working
  // directory no longer physically exists) before the physical-directory assertion,
  // rather than letting a stale registration's ENOENT abort topology resolution
  // entirely. This is fail-CLOSED, not fail-open: `registeredWorktreeRoots` is only
  // ever consumed to check that the *current* root is a member of it, so removing
  // entries can only shrink that set and can only turn a would-be acceptance into a
  // rejection, never the reverse -- a stale registration can never legitimately be
  // the current root, because the current root demonstrably exists (it was just
  // realpath'd above). Non-prunable entries still go through the unrelaxed
  // assertPhysicalDirectory/realpathSync check below and still throw on failure.
  // A registered, non-prunable worktree this host cannot resolve (for example a
  // WSL `/mnt` registration seen from native Windows) is an ENVIRONMENT condition,
  // not content drift: surface it as a typed, bounded error, never free text.
  // Only a failure of a registered NON-primary worktree is the foreign-worktree environment condition
  // (`cause` stays the closed enum existing readers assert). A failure of the PRIMARY root is a different
  // condition and propagates as its own typed error. Both keep the original error as `underlyingError`.
  const resolveRegisteredRoot = (root, isPrimary) => {
    try {
      return assertPhysicalDirectory(realpathSync(root));
    } catch (underlyingError) {
      if (isPrimary) {
        throw Object.assign(new Error("PO-GATE-PRIMARY-ROOT-UNAVAILABLE"), {
          code: "PO-GATE-PRIMARY-ROOT-UNAVAILABLE",
          underlyingError,
        });
      }
      throw Object.assign(new Error(PO_GATE_ENVIRONMENT_UNAVAILABLE_CODE), {
        code: PO_GATE_ENVIRONMENT_UNAVAILABLE_CODE,
        cause: "foreign-worktree",
        underlyingError,
      });
    }
  };
  const registeredWorktreeRoots = worktrees
    .filter((entry) => !entry.prunable)
    .map(({ root }) => resolveRegisteredRoot(root, root === primary.root));
  const primaryRoot = resolveRegisteredRoot(primary.root, true);
  return {
    repoRoot: observedRoot,
    gitCommonDir,
    primaryRoot,
    registeredWorktreeRoots,
    worktrees,
  };
}

export const PO_GATE_ENVIRONMENT_UNAVAILABLE_CODE = "DWP2-ENVIRONMENT-UNAVAILABLE";

/** Production entry used by pipeline-start, Verify and the approval writer. */
export function validatePoGateAuthorityForRepository({
  repoRoot,
  expectedPlanSha256 = undefined,
  expectedSpecSha256 = undefined,
  assumeSignedDesignApproval = false,
}, deps = {}) {
  let topology;
  try {
    topology = deps.topology ?? resolvePoGateRepositoryTopology(repoRoot, deps);
  } catch {
    return fail("PO-GATE-AUTHORITY-UNAVAILABLE", "Repository topology or authority inputs are unavailable.", PROFILE_REPAIR);
  }
  return validatePoGateAuthority({ ...topology, expectedPlanSha256, expectedSpecSha256, assumeSignedDesignApproval, deviceRebind: deps.deviceRebind !== false });
}

/** The current plan approval of the authoritative State, or null. Read-only. */
function activePlanApproval(repoRoot) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir: repoRoot });
    if (authority.status !== "ready") return null;
    const raw = readPhysicalFile(repoRoot, authority.state ?? (authority.source === "legacy" ? LEGACY_STATE : NEUTRAL_STATE));
    const state = JSON.parse(decodeUtf8(raw));
    return state?.planApproved === true && isPlainObject(state.planApproval) ? state.planApproval : null;
  } catch {
    return null;
  }
}

/** A device rebind receipt that binds the current approval to these freshly derived values, or null. */
export function deviceRebindFor(repoRoot, gitCommonDir, evidence) {
  try {
    const planApproval = activePlanApproval(repoRoot);
    if (!planApproval) return null;
    return readPlanApprovalDeviceRebind({ gitCommonDir: assertPhysicalDirectory(gitCommonDir), planApproval, current: evidence });
  } catch {
    return null;
  }
}

function loadReceipt(gitCommonDir) {
  const common = assertPhysicalDirectory(gitCommonDir);
  const path = poGateProfileReceiptPath(common);
  const parentRelative = relative(common, dirname(path)).split(sep).join("/");
  physicalPath(common, parentRelative, "directory");
  const info = lstatSync(path);
  const posixModeViolation = process.platform !== "win32" && (info.mode & 0o777) !== 0o600;
  if (!info.isFile() || info.isSymbolicLink() || realpathSync(path) !== path || posixModeViolation) {
    throw new Error("unsafe receipt");
  }
  const receiptRelative = relative(common, path).split(sep).join("/");
  const raw = decodeUtf8(readPhysicalFile(common, receiptRelative));
  if (process.platform === "win32") {
    if (assessWindowsPrivatePath(path).status !== "secure" || assessWindowsPrivatePath(dirname(path)).status !== "secure") throw new Error("unsafe receipt Windows assurance");
  } else if ((lstatSync(path).mode & 0o777) !== 0o600) throw new Error("unsafe receipt mode");
  const receipt = JSON.parse(raw);
  if (!validatePoGateProfileReceipt(receipt) || raw !== serializePoGateProfileReceipt(receipt)) {
    throw new Error("invalid receipt");
  }
  return { receipt, raw };
}

/**
 * The exact pair of project-relative files the PO profile receipt binds.
 *
 * Every writer of that receipt MUST bind these two files, because this is what
 * the authority validator reads back. Resolving the runtime manifest a second
 * time somewhere else is how the receipt silently starts binding the other
 * authority tier: the two manifest tiers are only *seeded* equal, never
 * guaranteed equal, so a divergence turns a freshly published receipt into a
 * PO-PROFILE-RECEIPT-STALE rejection with no human-visible cause.
 */
export function poGateProfileProjectionPaths(rootDir) {
  const authority = resolveProjectAuthorityPaths({ rootDir });
  const manifest = authority.status === "ready"
    ? authority.manifest
    : (existsSync(join(rootDir, NEUTRAL_MANIFEST)) ? NEUTRAL_MANIFEST : LEGACY_MANIFEST);
  return { source: PO_GATE_PROFILE_SOURCE, manifest };
}

function readProjection(root) {
  const { source, manifest } = poGateProfileProjectionPaths(root);
  const sourceBytes = readPhysicalFile(root, source);
  const runtimeBytes = readPhysicalFile(root, manifest);
  return {
    sourceBytes,
    runtimeBytes,
    sourceSha256: sha256(sourceBytes),
    runtimeSha256: sha256(runtimeBytes),
    humanFacing: configuredLanguage(sourceBytes, runtimeBytes),
  };
}

export function validatePoGateProfileSnapshot({ repoRoot, gitCommonDir, primaryRoot, registeredWorktreeRoots }) {
  let current;
  let common;
  let primary;
  try {
    current = assertPhysicalDirectory(repoRoot);
    common = assertPhysicalDirectory(gitCommonDir);
    primary = assertPhysicalDirectory(primaryRoot);
  } catch {
    return fail("PO-GATE-WORKTREE-INVALID", "The repository topology is not physical and canonical.", PROFILE_REPAIR);
  }
  if (
    !Array.isArray(registeredWorktreeRoots)
    || registeredWorktreeRoots.some((root) => normalizeAbsolute(root) === null)
    || !registeredWorktreeRoots.includes(current)
    || registeredWorktreeRoots[0] !== primary
  ) {
    return fail("PO-GATE-WORKTREE-UNREGISTERED", "The current or primary checkout is not the registered Git worktree authority.", PROFILE_REPAIR);
  }

  let loaded;
  try {
    loaded = loadReceipt(common);
  } catch {
    return fail("PO-PROFILE-RECEIPT-INVALID", "The common PO profile receipt is missing, unsafe, noncanonical or malformed.", PROFILE_REPAIR);
  }
  const { receipt, raw: receiptRaw } = loaded;
  let expectedFingerprint;
  try {
    expectedFingerprint = derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: primary });
  } catch {
    return fail("PO-PROFILE-RECEIPT-INVALID", "The repository fingerprint cannot be derived safely.", PROFILE_REPAIR);
  }
  // A receipt published by a pre-NVA-FINGERPRINT-1 pipeline version still
  // carries the old formula's value; accept it too rather than forcing an
  // unnecessary re-publish (poGateReceiptFingerprintMatches never writes).
  const fingerprintBinds = receipt.repositoryFingerprint === expectedFingerprint
    || poGateReceiptFingerprintMatches({ receiptFingerprint: receipt.repositoryFingerprint, gitCommonDir: common, primaryRoot: primary });
  if (!fingerprintBinds || receipt.canonicalPrimaryRoot !== primary) {
    return fail("PO-PROFILE-RECEIPT-STALE", "The common PO profile receipt does not bind the current primary checkout.", PROFILE_REPAIR);
  }

  let primaryProjection;
  try {
    primaryProjection = readProjection(primary);
  } catch {
    return fail("PO-PROFILE-RECEIPT-STALE", "The canonical primary profile cannot be read safely.", PROFILE_REPAIR);
  }
  if (
    primaryProjection.humanFacing === null
    || primaryProjection.humanFacing !== receipt.humanFacing
    || primaryProjection.sourceSha256 !== receipt.sourceSha256
    || primaryProjection.runtimeSha256 !== receipt.runtimeSha256
  ) {
    return fail("PO-PROFILE-RECEIPT-STALE", "The common PO profile receipt no longer matches the canonical primary profile.", PROFILE_REPAIR);
  }

  return {
    ok: true,
    current,
    value: {
      schema: PO_GATE_AUTHORITY_EVIDENCE_SCHEMA,
      humanFacing: receipt.humanFacing,
      sourceSha256: primaryProjection.sourceSha256,
      runtimeSha256: primaryProjection.runtimeSha256,
      receiptSha256: sha256(receiptRaw),
      repositoryFingerprint: receipt.repositoryFingerprint,
    },
  };
}

function activeFeatureState(repoRoot) {
  const authority = resolveProjectAuthorityPaths({ rootDir: repoRoot });
  // Any non-"ready" status (mixed, missing, unsafe, migration-required, invalid, ...)
  // is an ambiguous or unsafe authority resolution. Fail closed here rather than
  // silently falling back to a default state path -- the caller turns this into
  // PO-GATE-STATE-AUTHORITY-UNAVAILABLE.
  if (authority.status !== "ready") return { status: "unavailable" };
  const raw = readPhysicalFile(
    repoRoot,
    authority.state ?? (authority.source === "legacy" ? LEGACY_STATE : NEUTRAL_STATE),
  );
  const state = JSON.parse(decodeUtf8(raw));
  if (!Object.prototype.hasOwnProperty.call(state, "activeFeature")) return { status: "absent" };
  const active = state?.activeFeature;
  if (!isPlainObject(active) || typeof active.id !== "string" || active.id.trim() === "") return { status: "invalid" };
  const planPath = normalizeRepositoryPath(active.planPath);
  if (planPath === null || !PRD_NAME.test(basename(planPath))) return { status: "invalid" };
  // Same already-parsed object, no new I/O. Absent whenever the promoted PRD's
  // own marker was {de, en} (the operator-facing axis drove humanFacingLanguage
  // instead, unchanged) or whenever no promotion has set it at all.
  const documentLanguage = state?.continuity?.runtime?.documentLanguage ?? null;
  // After a Phoenix authority revision to a new folder, the continuity authority PRD path points
  // into the new folder while activeFeature.planPath still names the old one. The authority PRD
  // path is trusted only when it is a normalized prd_*.md path under specs/; anything else falls
  // back to planPath exactly as before.
  // Late binding: a draft package names its PRD by path alone, so the path comes from the shared seal reader, which gives it
  // for a sealed package and a draft alike and gives none for an authority without a valid shape.
  const authorityPrd = normalizeRepositoryPath(readAuthoritySeal(state?.continuity?.authority).paths?.prd);
  const authorityPrdPath = authorityPrd !== null && authorityPrd.startsWith("specs/") && PRD_NAME.test(basename(authorityPrd))
    ? authorityPrd
    : null;
  return { status: "active", id: active.id, planPath, authorityPrdPath, documentLanguage, signedDesignApproval: signedDesignApprovalOf(state),
    draftPackage: readAuthoritySeal(state?.continuity?.authority).status === "draft" };
}

// A draft package binds its PRD and Spec only at the approval, so the marker is still the author's line to update. The general text below
// names three lifecycle branches and sent agents through about 30 source reads (Codex greenfield 2026-11-08); here the state is known.
// C73 S5d: a verb seals the digest (submit-plan writes the Spec's current digest into the draft PRD, S5b measurement), so nothing here asks for a hand edit.
const draftSpecRepair = (planPath) => `This package is still a draft: run pipeline-state.mjs submit-plan --by <name> --profile <epic|feature|mini>, which seals the current spec.md digest into ${planPath}`
  + " itself, then commit the PRD and spec.md together and run the command again."
  + " No reopen-design and no PO step is needed. Every edit of spec.md needs this re-seal.";

// The digests the PO signed in a final design approval, or null. A stored approval that is current, unrevoked and made by signature IS the
// PO's content acknowledgement of exactly these bytes: the signature ceremony shows the PRD and Spec and binds both digests, and no step
// adds a marker line afterwards (it would change the signed bytes). Chat approval stays out: it is an attribution, not a proof.
function signedDesignApprovalOf(state) {
  const record = state?.planApproval;
  if (state?.planApproved !== true || state?.planRevocation) return null;
  if (!["pipeline.plan-approval.v8", "pipeline.plan-approval.v9"].includes(record?.schema)) return null;
  if (record?.designApproval?.mode === "signature") {
    const planSha256 = record?.designApprovalBinding?.sources?.prd?.sha256;
    const specSha256 = record?.designApprovalBinding?.sources?.spec?.sha256;
    return SHA256.test(planSha256 ?? "") && SHA256.test(specSha256 ?? "") ? { planSha256, specSha256 } : null;
  }
  if (state?.planSubmission?.profile === "mini" && typeof record?.approvedBy === "string" && record.approvedBy.startsWith("verified:")) {
    const planSha256 = record?.poGateAuthority?.planSha256;
    const specSha256 = record?.poGateAuthority?.specSha256;
    return SHA256.test(planSha256 ?? "") && SHA256.test(specSha256 ?? "") ? { planSha256, specSha256 } : null;
  }
  return null;
}

function prdAuthority(repoRoot, active, expectedLanguage, requireAcknowledgement) {
  // The PRD the gate binds: the authority PRD path when present and valid, else planPath.
  const boundPlanPath = active.authorityPrdPath ?? active.planPath;
  const featureDirectory = dirname(boundPlanPath).split(sep).join("/");
  let directory;
  try {
    directory = physicalPath(repoRoot, featureDirectory, "directory");
  } catch {
    return fail("PO-GATE-FEATURE-PATH-INVALID", "The active feature directory is not a physical repository directory.", PRD_REPAIR);
  }

  const listPrds = () => {
    const entries = readdirSync(directory, { withFileTypes: true })
      .filter(({ name }) => PRD_NAME.test(name))
      .sort((left, right) => left.name.localeCompare(right.name));
    if (entries.some((entry) => !entry.isFile() || entry.isSymbolicLink())) {
      throw new Error("unsafe PRD entry");
    }
    return entries.map(({ name }) => name);
  };
  let prds;
  try {
    prds = listPrds();
  } catch {
    return fail("PO-GATE-FEATURE-PATH-INVALID", "The active feature directory cannot be inspected safely.", PRD_REPAIR);
  }

  if (prds.length !== 1) {
    const shown = prds.slice(0, 5).map((name) => `${featureDirectory}/${name}`).join(", ");
    const more = prds.length > 5 ? ` and ${prds.length - 5} more` : "";
    const found = prds.length === 0 ? "none" : `${shown}${more}`;
    const hint = prds.length === 0
      ? " The bound plan path probably points at a folder the PRD no longer lives in; rebind activeFeature.planPath through the sanctioned revision route, not by moving files."
      : "";
    return fail(
      "PO-GATE-PRD-CARDINALITY",
      `The active feature directory must contain exactly one prd_*.md file. Feature directory: ${featureDirectory}; bound plan path: ${boundPlanPath}; prd_*.md files found: ${prds.length} (${found}).${hint}`,
      PRD_REPAIR,
    );
  }
  const onlyPlanPath = `${featureDirectory}/${prds[0]}`;
  if (onlyPlanPath !== boundPlanPath) {
    return fail(
      "PO-GATE-PLAN-PATH-MISMATCH",
      `The sole active PRD does not equal activeFeature.planPath. Sole PRD found: ${onlyPlanPath}; bound plan path: ${boundPlanPath}.`,
      PRD_REPAIR,
    );
  }

  let planBytes;
  try {
    planBytes = readPhysicalFile(repoRoot, boundPlanPath);
    if (JSON.stringify(listPrds()) !== JSON.stringify(prds)) {
      return fail("PO-GATE-PRD-CARDINALITY", "The active PRD set changed while authority was inspected.", PRD_REPAIR);
    }
  } catch {
    return fail("PO-GATE-FEATURE-PATH-INVALID", "The active PRD is not a physical regular repository file.", PRD_REPAIR);
  }
  let text;
  try {
    text = decodeUtf8(planBytes);
  } catch {
    return fail("PO-GATE-PRD-LANGUAGE-MISMATCH", "The active PRD is not canonical UTF-8 text.", ENCODING_REPAIR);
  }
  const markers = [...text.matchAll(PRD_LANGUAGE_MARKER)].map((match) => match[1]);
  if (markers.length !== 1 || markers[0] !== expectedLanguage) {
    // C72 C48: name the expected and the found language with where each comes from, so the repair is one edit.
    const expectedFrom = active.documentLanguage != null ? "the feature's documentLanguage (continuity.runtime.documentLanguage)" : "language.human_facing of the PO profile (pipeline.user.yaml)";
    const found = markers.length === 0 ? "no po-language marker" : `${markers.map((marker) => `"${marker}"`).join(", ")} (${markers.length === 1 ? "the one marker" : `${markers.length} markers`} in ${boundPlanPath})`;
    return fail(
      "PO-GATE-PRD-LANGUAGE-MISMATCH",
      `The active PRD must declare the repository-scoped PO language exactly once: expected "${expectedLanguage}" from ${expectedFrom}; found ${found}.`,
      LANGUAGE_REPAIR(expectedLanguage, active.documentLanguage != null),
    );
  }

  const specPath = `${featureDirectory}/spec.md`;
  let specBytes;
  try {
    specBytes = readPhysicalFile(repoRoot, specPath);
  } catch {
    return fail("PO-GATE-PRD-SPEC-MISMATCH", "The active PRD must bind the neighboring physical spec.md bytes exactly once.", SPEC_REPAIR);
  }
  const specSha256 = sha256(specBytes);
  const specMarkers = [...text.matchAll(TECHNICAL_SPEC_MARKER)].map((match) => match[1]);
  // Absent (zero) and duplicate (more than one) markers are the same defect
  // from the caller's point of view -- there is no single recorded digest to
  // compare -- and neither is a "the two documents disagree" defect, so both
  // get the missing-marker code and its own remedy rather than the mismatch
  // one below.
  if (specMarkers.length !== 1) {
    return fail("PO-GATE-PRD-SPEC-MARKER-MISSING", "The active PRD must carry the technical Spec marker exactly once.", SPEC_MARKER_MISSING_REPAIR);
  }
  if (specMarkers[0] !== specSha256) {
    return fail("PO-GATE-PRD-SPEC-MISMATCH", `The active PRD technical Spec marker must exactly match the neighboring spec.md bytes (marker ${specMarkers[0]}, spec.md ${specSha256}).`,
      active.draftPackage ? draftSpecRepair(boundPlanPath) : SPEC_REPAIR);
  }
  // Additive third precondition, checked only once the mechanical path/
  // cardinality check and the byte-exact Spec-digest binding above both
  // already hold: the PO's own explicit acknowledgement that this PRD's
  // content is sound and consistent with that same spec.md (backlog item
  // 2026-08-07-a-promoted-feature-can-never-pass-the-plan-gate.md). Absent and
  // duplicate are the same defect for the same reason as the Spec marker
  // above -- there is no single acknowledgement to trust either way.
  // Enforcement is gated on requireAcknowledgement: this same function also
  // backs a purely read-only diagnostic path (check-po-gate-authority.mjs's
  // passive read, which never binds expectedPlanSha256/expectedSpecSha256)
  // that never carried this marker before and must not be forced to
  // retroactively. Only an ACTIVE approval/rebind validation -- the caller
  // passing at least one of those two expected digests -- requires it.
  const signedByPo = active.signedDesignApproval?.planSha256 === sha256(planBytes) && active.signedDesignApproval?.specSha256 === specSha256;
  if (requireAcknowledgement && !signedByPo) {
    const acknowledgementMarkers = [...text.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)];
    if (acknowledgementMarkers.length !== 1) {
      return fail(
        "PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING",
        "The active PRD must carry the PO's plan acknowledgement marker exactly once.",
        ACKNOWLEDGEMENT_REPAIR,
      );
    }
  }
  return {
    ok: true,
    planSha256: sha256(planBytes),
    specPath,
    specSha256,
  };
}

/**
 * Validate the repository-scoped authority from caller-resolved Git topology.
 * Returned failures and evidence intentionally contain no absolute path.
 */
export function validatePoGateAuthority({
  repoRoot,
  gitCommonDir,
  primaryRoot,
  registeredWorktreeRoots,
  expectedPlanSha256 = undefined,
  expectedSpecSha256 = undefined,
  deviceRebind = true,
  assumeSignedDesignApproval = false,
}) {
  const profile = validatePoGateProfileSnapshot({ repoRoot, gitCommonDir, primaryRoot, registeredWorktreeRoots });
  if (!profile.ok) return profile;
  const { current, value: profileEvidence } = profile;

  let active;
  try {
    active = activeFeatureState(current);
  } catch {
    active = { status: "invalid" };
  }
  if (active.status === "invalid") {
    return fail("PO-GATE-ACTIVE-FEATURE-INVALID", "The active feature and planPath are missing or unsafe.", PRD_REPAIR);
  }
  if (active.status === "unavailable") {
    return fail("PO-GATE-STATE-AUTHORITY-UNAVAILABLE", "The authoritative State projection is unavailable or mixed.", PRD_REPAIR);
  }
  if (active.status === "absent") {
    if (expectedPlanSha256 !== undefined || expectedSpecSha256 !== undefined) {
      return fail("PO-GATE-PLAN-DIGEST-STALE", "The active PRD authority no longer exists.", SNAPSHOT_REPAIR);
    }
    return { ok: true, code: "PO-GATE-AUTHORITY-VALID", value: profileEvidence };
  }
  // A hosted project's document language stands in for the operator-facing one
  // only when set; unset (the {de, en}-marker or pre-GF-070 case) falls back to
  // today's exact behavior.
  const expectedDocumentLanguage = active.documentLanguage ?? profileEvidence.humanFacing;
  // Passed (not undefined) => ACTIVE approval/rebind validation => the PO
  // acknowledgement marker must fire. Not passed => passive diagnostic read
  // (e.g. check-po-gate-authority.mjs) => it must not.
  // The entry gate asks, before the signature is requested, whether the signed approval of exactly these bytes would pass. It only
  // answers that question: the marker is waived for real only by a stored signed approval (signedDesignApprovalOf).
  const requireAcknowledgement = (expectedPlanSha256 !== undefined || expectedSpecSha256 !== undefined) && !assumeSignedDesignApproval;
  const prd = prdAuthority(current, active, expectedDocumentLanguage, requireAcknowledgement);
  if (!prd.ok) return prd;
  if (expectedPlanSha256 !== undefined && (!SHA256.test(expectedPlanSha256) || expectedPlanSha256 !== prd.planSha256)) {
    return fail("PO-GATE-PLAN-DIGEST-STALE", "The active PRD changed after the authority snapshot was taken.", SNAPSHOT_REPAIR);
  }
  if (expectedSpecSha256 !== undefined && (!SHA256.test(expectedSpecSha256) || expectedSpecSha256 !== prd.specSha256)) {
    return fail("PO-GATE-PRD-SPEC-MISMATCH", "The active Spec changed after the authority snapshot was taken.", SNAPSHOT_REPAIR);
  }

  const evidence = {
    schema: PO_GATE_AUTHORITY_EVIDENCE_V2_SCHEMA,
    humanFacing: profileEvidence.humanFacing,
    sourceSha256: profileEvidence.sourceSha256,
    runtimeSha256: profileEvidence.runtimeSha256,
    receiptSha256: profileEvidence.receiptSha256,
    repositoryFingerprint: profileEvidence.repositoryFingerprint,
    planPath: active.authorityPrdPath ?? active.planPath,
    planSha256: prd.planSha256,
    specPath: prd.specPath,
    specSha256: prd.specSha256,
  };
  // R7-5: a verified device rebind reports the approval's origin device-local values; every
  // other field above stays freshly derived from this checkout.
  const rebind = deviceRebind ? deviceRebindFor(current, gitCommonDir, evidence) : null;
  return { ok: true, code: "PO-GATE-AUTHORITY-VALID", value: rebind ? withOriginDeviceValues(evidence, rebind) : evidence };
}

export class PrivateBoundaryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PrivateBoundaryError";
    this.code = code;
  }
}

export function pbFail(code, message) {
  throw new PrivateBoundaryError(code, message);
}

function windowsVerdictDetail(state) {
  const reason = String(state?.reason ?? "no reason given")
    .replace(/[A-Za-z]:[\\/][^\s]*|\/[^\s]*/gu, "<path>")
    .replace(/[^\x20-\x7e]/gu, "?")
    .slice(0, 120);
  return `${state?.status ?? "unknown"}: ${reason}`;
}

export function assertPrivateRegularFile(path, label = "private file", { assess = assessWindowsPrivatePath } = {}) {
  const info = lstatSync(path);
  const posixModeViolation = process.platform !== "win32" && (info.mode & 0o077) !== 0;
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || posixModeViolation) {
    pbFail("PB-FILE", `${label} must be a mode-0600 single-link regular file`);
  }
  if (process.platform === "win32") {
    const fileState = assess(path);
    const parentState = assess(dirname(path));
    if (fileState.status !== "secure" || parentState.status !== "secure") {
      const which = fileState.status !== "secure" ? "file " + windowsVerdictDetail(fileState) : "parent " + windowsVerdictDetail(parentState);
      pbFail("PB-WINDOWS-ASSURANCE", `${label} Windows assurance is unavailable or insecure (${which})`);
    }
  }
  return info;
}

export function readPrivateFile(path, label = "private file") {
  assertPrivateRegularFile(path, label);
  return readFileSync(path, "utf8");
}

export function readPrivateJson(path, label = "private JSON") {
  try {
    return JSON.parse(readPrivateFile(path, label));
  } catch (error) {
    if (error instanceof PrivateBoundaryError) throw error;
    pbFail("PB-JSON", `${label} is malformed`);
  }
}

export const PLAN_APPROVAL_DEVICE_REBIND_SCHEMA = "pipeline.plan-approval-device-rebind.v1";

export const DEVICE_LOCAL_AUTHORITY_FIELDS = Object.freeze(["receiptSha256", "repositoryFingerprint"]);

// G20-58: kept identical to lib/plan-approval-device-rebind.mjs (this kernel reader stays import-closed). A receipt
// carries either exactly the device-local fields or these plus the profile source digest, which only rebind-approval
// writes after verifying that the approved and current profile source differ in nothing but the model routing.
export const PROFILE_SOURCE_REBIND_FIELDS = Object.freeze([...DEVICE_LOCAL_AUTHORITY_FIELDS, "sourceSha256"]);

// F36: plus the runtime manifest digest, written only after rebind-approval verified the manifests differ in modelRouting alone.
export const PROFILE_ROUTING_REBIND_FIELDS = Object.freeze([...PROFILE_SOURCE_REBIND_FIELDS, "runtimeSha256"]);

const REBIND_FIELD_SETS = [DEVICE_LOCAL_AUTHORITY_FIELDS, PROFILE_SOURCE_REBIND_FIELDS, PROFILE_ROUTING_REBIND_FIELDS];

const RECEIPT_DIRECTORY = ["agent-pipeline", "rebind-approval"];

export const DEVICE_REBIND_SHA256 = /^[a-f0-9]{64}$/u;

const DEVICE_REBIND_RECEIPT_KEYS = ["schema", "approvalSha256", "origin", "device", "envelopeSha256", "verifiedAt"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const sameKeys = (value, keys) => isObject(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());

export const deviceValues = (value, fields = DEVICE_LOCAL_AUTHORITY_FIELDS) => Object.fromEntries(fields.map((key) => [key, value?.[key]]));

export const validDeviceValues = (value, fields = DEVICE_LOCAL_AUTHORITY_FIELDS) => sameKeys(value, fields)
  && fields.every((key) => DEVICE_REBIND_SHA256.test(value[key] ?? ""));

/** True only when both values carry the same keys and differ in nothing but the given rebindable fields. */
export function differsOnlyInDeviceFields(stored, current, fields = DEVICE_LOCAL_AUTHORITY_FIELDS) {
  if (!isObject(stored) || !isObject(current)) return false;
  const keys = Object.keys(stored).sort();
  if (JSON.stringify(keys) !== JSON.stringify(Object.keys(current).sort())) return false;
  if (!fields.every((key) => keys.includes(key))) return false;
  return keys.every((key) => fields.includes(key)
    || JSON.stringify(stored[key]) === JSON.stringify(current[key]));
}

/** The value with its device-local fields replaced by the receipt's origin values. */
export function withOriginDeviceValues(value, rebind) {
  return { ...value, ...rebind.origin };
}

export function planApprovalDeviceRebindPath(gitCommonDir, approvalSha256, deviceFingerprint) {
  return join(gitCommonDir, ...RECEIPT_DIRECTORY, `plan-approval-${approvalSha256}-${deviceFingerprint}.json`);
}

/**
 * The rebind that applies to this approval on this device, or null.
 * `current` is this device's freshly derived authority value. Every mismatch, a malformed or
 * unsafe receipt and an absent receipt all return null, so the caller keeps its own refusal.
 */
export function readPlanApprovalDeviceRebind({ gitCommonDir, planApproval, current }) {
  try {
    const stored = planApproval?.poGateAuthority;
    if (!differsOnlyInDeviceFields(stored, current, PROFILE_ROUTING_REBIND_FIELDS)) return null;
    const approvalSha256 = sha256CanonicalJson(planApproval);
    if (!DEVICE_REBIND_SHA256.test(current?.repositoryFingerprint ?? "")) return null;
    const receipt = readPrivateJson(planApprovalDeviceRebindPath(gitCommonDir, approvalSha256, current.repositoryFingerprint),
      "plan approval device rebind receipt");
    if (!sameKeys(receipt, DEVICE_REBIND_RECEIPT_KEYS) || receipt.schema !== PLAN_APPROVAL_DEVICE_REBIND_SCHEMA
      || receipt.approvalSha256 !== approvalSha256 || !DEVICE_REBIND_SHA256.test(receipt.envelopeSha256 ?? "")) return null;
    const fields = REBIND_FIELD_SETS.find((set) => sameKeys(receipt.origin, set));
    if (!fields || !validDeviceValues(receipt.origin, fields) || !validDeviceValues(receipt.device, fields)) return null;
    // A device-local-only receipt never covers a changed profile source: the field set decides what may differ.
    if (!differsOnlyInDeviceFields(stored, current, fields)) return null;
    const origin = deviceValues(stored, fields), device = deviceValues(current, fields);
    if (fields.some((key) => receipt.origin[key] !== origin[key] || receipt.device[key] !== device[key])) return null;
    return { origin: receipt.origin, device: receipt.device, envelopeSha256: receipt.envelopeSha256 };
  } catch {
    return null;
  }
}

export function planSpecIsPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Repository canonical JSON: recursive lexical keys and JSON scalar bytes. */
export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TypeError("canonical JSON accepts safe integers only");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!planSpecIsPlainObject(value)) throw new TypeError("canonical JSON accepts plain JSON values only");
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function sha256CanonicalJson(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}
