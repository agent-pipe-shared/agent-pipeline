// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-maintenance-window-core" (layer 0), split out of guard-maintenance-window.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { KERNEL_PATHS_A } from "./guard-maintenance-window-kernel-paths-a.mjs";
import { KERNEL_PATHS_B } from "./guard-maintenance-window-kernel-paths-b.mjs";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { LEGACY_GUARD_CONFIG, NEUTRAL_GUARD_CONFIG, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { repositoryPathIdentityOrSelf } from "./repository-path-identity.mjs";

export class GuardMaintenanceWindowError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GuardMaintenanceWindowError";
    this.code = code;
  }
}

export function fail(code, message) {
  throw new GuardMaintenanceWindowError(code, message);
}

export function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha(value) {
  return createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : canonical(value)).digest("hex");
}

export const SHA256 = /^[a-f0-9]{64}$/u;

// ---------------------------------------------------------------------------------
// Constants (design note: "New file: lib/guard-maintenance-window.mjs")
// ---------------------------------------------------------------------------------

/** GS-6 is the only enumerated liftable id; every TP-* id is liftable by prefix. */
export const LIFTABLE_RULE_IDS = Object.freeze(["GS-6"]);

const LIFTABLE_TP_PREFIX = "TP-";

/** True only for "GS-6" or an id starting "TP-" — never for GS-1..GS-5/GS-7 or anything else. */
export function isLiftableRuleId(ruleId) {
  return typeof ruleId === "string" && (LIFTABLE_RULE_IDS.includes(ruleId) || ruleId.startsWith(LIFTABLE_TP_PREFIX));
}

/**
 * Repository-relative paths that are refused unconditionally, before any window
 * lookup at all — the code that verifies windows, that decides whether GS-6 fires,
 * the plugin's own manifest, the grammar/lifecycle guards, and the trust anchor
 * itself. A window covering one of these paths is worthless-by-construction: the
 * calling guard checks this list FIRST and never reaches `windowCoversRule` at all
 * for a kernel path.
 */
export const NEVER_LIFTABLE_KERNEL_PATHS = Object.freeze([...KERNEL_PATHS_A, ...KERNEL_PATHS_B]);

// The "plugins/pipeline-core/..." entries above are written against whatever
// directory CONTAINS the currently-enforcing plugin root's own "plugins/pipeline-core"
// segment. In a self-hosted checkout that anchor is the project root, but in a
// globally-installed marketplace copy the live plugin root is NOT inside `rootDir`
// at all (guard-gate-strength.mjs's own `livePluginRoots()` deliberately decouples
// "the copy that is enforcing right now" from the project directory). Checking only
// against `rootDir` would therefore silently miss every "plugins/pipeline-core/..."
// kernel entry in that layout -- exactly the recursive hole ADR-0058 names ("a GS-6
// window covers the code that verifies GS-6 windows"). So this checks BOTH anchors.
const PLUGIN_KERNEL_SUFFIXES = NEVER_LIFTABLE_KERNEL_PATHS
  .filter((path) => path.startsWith("plugins/pipeline-core/"))
  .map((path) => path.slice("plugins/pipeline-core/".length).toLowerCase());

const PROJECT_KERNEL_PATHS = NEVER_LIFTABLE_KERNEL_PATHS
  .filter((path) => !path.startsWith("plugins/pipeline-core/"))
  .map((path) => path.toLowerCase());

/**
 * Same normalization as `gateStrengthRuleFor`: forward-slashed, case-insensitive, root-relative.
 * Null when `filePath` escapes `anchor`. That includes a path on another win32 volume: there
 * `relative()` has no relative spelling and returns the ABSOLUTE target, which carries no `..`
 * prefix and would otherwise read as "inside the anchor" (GS-6, Ruling 140).
 */
export function normalizeRepoRelativePath(anchor, filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) return null;
  let root;
  try { root = resolve(anchor); } catch { return null; }
  const absolute = isAbsolute(filePath) ? resolve(filePath) : resolve(root, filePath);
  const rel = relative(root, absolute);
  if (rel === "" || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) return null;
  return rel.split(sep).join("/").toLowerCase();
}

/**
 * True when `filePath` names a hardcoded kernel path. `livePluginRoot`, when
 * supplied, is checked as its own anchor (its parent directory) IN ADDITION to
 * `rootDir`, so a globally-installed plugin's kernel files are still caught even
 * though they are not inside the governed project.
 */
export function isNeverLiftableKernelPath(filePath, { rootDir, livePluginRoot = null } = {}) {
  const projectRelative = normalizeRepoRelativePath(rootDir, filePath);
  if (projectRelative !== null && PROJECT_KERNEL_PATHS.includes(projectRelative)) return true;
  if (projectRelative !== null && PLUGIN_KERNEL_SUFFIXES.some((suffix) => projectRelative === `plugins/pipeline-core/${suffix}`)) return true;
  if (livePluginRoot) {
    const pluginRelative = normalizeRepoRelativePath(livePluginRoot, filePath);
    if (pluginRelative !== null && PLUGIN_KERNEL_SUFFIXES.includes(pluginRelative)) return true;
  }
  return false;
}

/** Fixed, short ceiling: hours, not days (ADR-0058 point 4). */
export const MAX_WINDOW_TTL_MS = 4 * 60 * 60 * 1000;

export const GMW_REQUEST_SCHEMA = "pipeline.guard-maintenance-window-request.v1";

export const GMW_WINDOW_SCHEMA = "pipeline.guard-maintenance-window.v1";

// ---------------------------------------------------------------------------------
// Physical-safety / storage primitives (duplicated from human-guard-override.mjs;
// see the DUPLICATION NOTE at the top of this file).
// ---------------------------------------------------------------------------------

export function physicalRoot(root) {
  const physical = realpathSync(resolve(root));
  const info = lstatSync(physical);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-ROOT", "repository root is not physical");
  return physical;
}

export function git(root, args, spawn = spawnSync) {
  const result = spawn("git", args, { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });
  if (!isSuccessfulSpawn(result)) {
    const operation = args.map((value) => String(value).replace(/[^A-Za-z0-9._=-]/gu, "_")).join("-").slice(0, 120);
    const outcome = result?.error?.code ?? result?.error?.name ?? result?.signal ?? `exit-${String(result?.status)}`;
    fail("GMW-GIT", `repository identity is unavailable (operation=${operation}, outcome=${outcome})`);
  }
  return String(result.stdout ?? "").trim();
}

export function topology(root, spawn = spawnSync) {
  const physical = physicalRoot(root);
  const top = realpathSync(git(physical, ["rev-parse", "--show-toplevel"], spawn));
  if (top !== physical) fail("GMW-ROOT", "window root must be the physical repository top");
  const rawCommon = git(physical, ["rev-parse", "--path-format=absolute", "--git-common-dir"], spawn);
  const common = realpathSync(isAbsolute(rawCommon) ? rawCommon : resolve(physical, rawCommon));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-COMMON-DIR", "Git common directory is unsafe");
  return { root: physical, common };
}

function secureDirectory(path, {
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
  hardenWindowsPrivateDirectoryFn = hardenWindowsPrivateDirectory,
} = {}) {
  const existed = existsSync(path);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("GMW-STORAGE", "window directory is unsafe");
  if (platform === "win32") {
    const assurance = existed ? assessWindowsPrivatePathFn(path) : hardenWindowsPrivateDirectoryFn(path);
    if (assurance.status !== "secure") fail("GMW-DACL", "window directory DACL is not owner-private");
  } else if ((info.mode & 0o077) !== 0) {
    try { chmodSync(path, 0o700); } catch {}
    if ((lstatSync(path).mode & 0o077) !== 0) fail("GMW-PERMISSIONS", "window directory is not owner-private");
  }
  return path;
}

export function safePrivateFile(path, { platform = process.platform, assessWindowsPrivatePathFn = assessWindowsPrivatePath } = {}) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail("GMW-STORAGE", "window file is unsafe");
  if (platform === "win32") {
    if (assessWindowsPrivatePathFn(path).status !== "secure") fail("GMW-DACL", "window file DACL is not owner-private");
  } else if ((info.mode & 0o077) !== 0) fail("GMW-PERMISSIONS", "window file is not owner-private");
  return info;
}

function writeExclusive(path, bytes) {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
  safePrivateFile(path);
}

export function writeAtomic(path, bytes) {
  const tmp = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeExclusive(tmp, bytes);
    renameSync(tmp, path);
    safePrivateFile(path);
  } finally {
    try { unlinkSync(tmp); } catch {}
  }
}

/**
 * `create: false` resolves the same paths WITHOUT creating or hardening the directory
 * — for read-only callers (`describeGuardMaintenanceWindowRequest`) that must not leave
 * a directory behind in a repository that has never used a window. The per-file
 * owner-private check (`safePrivateFile`) still runs on every read.
 */
export function storagePaths(common, { create = true } = {}) {
  const directory = join(common, "agent-pipeline", "guard-maintenance-window");
  const base = create ? secureDirectory(directory) : directory;
  return { base, request: join(base, "request.json"), window: join(base, "window.json") };
}

/** Same algorithm as human-guard-override.mjs's `pluginSourceTreeSha256` (duplicated; see header). */
export function pluginTreeSha256(root) {
  const entries = [];
  const visit = (directory, prefix = "") => {
    const children = readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      const relativePath = prefix === "" ? child.name : `${prefix}/${child.name}`;
      const absolutePath = join(directory, child.name);
      const info = lstatSync(absolutePath);
      if (info.isSymbolicLink()) fail("GMW-PLUGIN-SOURCE", "live plugin root contains a symbolic link");
      if (info.isDirectory()) { visit(absolutePath, relativePath); continue; }
      if (!info.isFile() || info.nlink !== 1 || realpathSync(absolutePath) !== absolutePath) {
        fail("GMW-PLUGIN-SOURCE", "live plugin root contains an unsafe entry");
      }
      entries.push({ path: relativePath, sha256: sha(readFileSync(absolutePath)) });
    }
  };
  visit(root);
  return sha(entries);
}

/**
 * NVA-GMWFINGERPRINT-1: fold the WSL2 default-automount `/mnt/<drive>/...` spelling
 * and the native Windows `<DRIVE>:\...` spelling of one physical path into a single
 * lower-cased identity before `repoFingerprint()` hashes it -- the SAME construction
 * as `canonicalRepositoryPathIdentity`/`windowsDriveLetterIdentity`
 * (po-gate-authority.mjs) and `fingerprintIdentity`/`windowsDriveLetterFingerprintIdentity`
 * (codex-onboarding-runtime.mjs, NVA-FINGERPRINT-1/1858a21b).
 *
 * NVA-PATHIDENT-1 (2026-08-28): NO LONGER MIRRORED. The three copies were extracted
 * into `lib/repository-path-identity.mjs`, imported above, and this function is now a
 * one-line wrapper over `repositoryPathIdentityOrSelf`. The previous note here
 * argued for keeping a local copy on the grounds that importing
 * codex-onboarding-runtime.mjs would drag that module's launch-ticket/host-adapter
 * import surface into this never-liftable kernel file for ~10 lines of regex. That
 * reasoning was sound and is not overturned -- the extraction answers it instead:
 * the shared module pulls in nothing but `node:path`, so this file's dependency
 * surface does not widen. The house rule this file's own DUPLICATION NOTE states
 * ("small physical-safety primitive stays local") is about primitives with no safe
 * shared home; this one now has one.
 *
 * The shared module is itself a `NEVER_LIFTABLE_KERNEL_PATHS` entry (GMWKC01 would
 * fail otherwise, since this is a kernel file) and is named in
 * docs/guard-maintenance-window-threat-model.md (GMWKC03).
 *
 * `repo.root`/`repo.common` are already realpathSync'd absolute paths by the time
 * `repoFingerprint()` calls this (physicalRoot/topology above), so no further
 * resolving is attempted here -- only the cross-notation fold. A path outside the
 * recognized drive-letter/mount world (the common case: a plain POSIX checkout) is
 * returned byte-for-byte, never lower-cased or otherwise touched: NTFS/DrvFs are
 * case-insensitive so folding case is safe ONLY once a path is recognized as
 * belonging to that world -- a same-string different-case plain POSIX pair can be
 * two genuinely different directories on a case-sensitive filesystem and must never
 * be merged (AC-2).
 */
export function repoPathIdentity(path) {
  return repositoryPathIdentityOrSelf(path);
}

export function repoFingerprint(repo) {
  return sha({ physicalRoot: repoPathIdentity(repo.root), physicalCommon: repoPathIdentity(repo.common) });
}

/**
 * Pre-NVA-GMWFINGERPRINT-1 formula, kept verbatim (raw `repo.root`/`repo.common`
 * strings, no cross-notation folding) so a request/window record a previous
 * pipeline version already wrote can still be recognized -- read-only lookback,
 * mirrors po-gate-authority.mjs's `derivePoGateRepositoryFingerprintLegacy` /
 * `poGateReceiptFingerprintMatches` split. Never used to WRITE a new record; every
 * write below goes through `repoFingerprint()` above.
 */
export function repoFingerprintLegacy(repo) {
  return sha({ physicalRoot: repo.root, physicalCommon: repo.common });
}

/**
 * True when `storedFingerprint` binds `repo`'s physical identity under the current
 * (normalized) formula OR the pre-fix (raw) one -- a request/window record written
 * by older code, from either access-path notation, is still found. Never writes.
 */
export function repoFingerprintMatches(storedFingerprint, repo) {
  return typeof storedFingerprint === "string"
    && (storedFingerprint === repoFingerprint(repo) || storedFingerprint === repoFingerprintLegacy(repo));
}

// ---------------------------------------------------------------------------------
// Request shape validation
// ---------------------------------------------------------------------------------

export function validSubject(value) {
  return object(value)
    && Array.isArray(value.scopeRuleIds) && value.scopeRuleIds.length > 0
    && value.scopeRuleIds.every((id) => typeof id === "string")
    // `expiresAtMs` is the SIGNED, absolute bound (F1/F2 fix): prepare() computes and
    // clamps it once, install() writes it through verbatim, and currentGuardMaintenanceWindow()
    // derives validity purely from this signed value. It is never recomputed from a
    // relative ttlSeconds interpreted against a later, attacker-influenceable "now".
    && Number.isFinite(value.expiresAtMs) && value.expiresAtMs > 0
    && typeof value.reason === "string" && value.reason.trim() !== ""
    && SHA256.test(value.repoFingerprintSha256 ?? "")
    && SHA256.test(value.openingTreeSha256 ?? "")
    && typeof value.nonce === "string" && value.nonce.length > 0;
}

/** F3 defense in depth: never trust a stored/rebuilt subject's scope claim without re-checking the closed set. */
export function validScope(scopeRuleIds) {
  return Array.isArray(scopeRuleIds) && scopeRuleIds.length > 0 && scopeRuleIds.every(isLiftableRuleId);
}

// ---------------------------------------------------------------------------------
// Mandatory stage-0 self-check (PHX-WP-STAGE0-SELFCHECK;
// backlog/items/2026-08-09-elephant-authored-production-diff-closed-its-own-gating-criterion.md).
//
// A signed GMW record only ever authorizes LIFTING FILE PROTECTION (GS-6/TP-*); it
// has never authorized -- and still does not authorize -- an Elephant session to
// author the commit itself instead of dispatching a Goldfish (EL-01/EL-16). The
// backlog item's root cause was exactly this conflation, made as an implicit
// judgment call under TTL time pressure. This block closes that gap by making the
// declaration EXPLICIT, STATED and STRUCTURALLY MANDATORY on every prepare()/
// install() call -- not part of the PO-signed `subject` (the PO's signature
// authorizes a file-protection lift, never an authorship judgment, which stays the
// Elephant's own gate per EL-03(c)), but a caller precondition that fails closed,
// exactly like the F3 scope re-check above, independently in BOTH prepare() and
// install() so a hand-built request cannot bypass prepare()'s own check either.
// ---------------------------------------------------------------------------------

export const AUTHORSHIP_MODES = Object.freeze(["goldfish-dispatch", "elephant-direct"]);

/** Shape/membership only: one of the two closed authorship-mode strings, never omitted or defaulted. */
export function validAuthorshipMode(value) {
  return typeof value === "string" && AUTHORSHIP_MODES.includes(value);
}

/** Shape only -- EL-01's stage-0 fast-path definition (roles/elephant.md EL-01): file count, diff-line count, explicit no-test-file confirmation. */
export function validStage0Selfcheck(value) {
  return object(value)
    && Number.isInteger(value.filesChanged) && value.filesChanged >= 0
    && Number.isInteger(value.diffLines) && value.diffLines >= 0
    && typeof value.touchesTestFile === "boolean";
}

/** EL-01's stage-0 fast-path arithmetic (ADR-0101): <=3 files, <=60 diff lines; a window never admits a test-file change (ADR-0101 Decision 5). Presumes `validStage0Selfcheck(value)` already passed. */
export function stage0Qualifies(value) {
  return value.filesChanged <= 3 && value.diffLines <= 60 && value.touchesTestFile === false;
}

/** Non-throwing counterpart of assertStage0Declaration, for the read path (currentGuardMaintenanceWindow), which reports "absent" rather than throwing. */
export function validStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (!validAuthorshipMode(authorshipMode)) return false;
  if (authorshipMode !== "elephant-direct") return true;
  return validStage0Selfcheck(stage0Selfcheck) && stage0Qualifies(stage0Selfcheck);
}

/**
 * Backward-compat variant of validStage0Declaration, used ONLY on the stored-record
 * read path (currentGuardMaintenanceWindow) -- never in assertStage0Declaration,
 * which governs prepare()/install() and must keep demanding an explicit declaration
 * for every window created from here on (PHX-WP-STAGE0-SELFCHECK-BACKCOMPAT).
 *
 * A window record written before this field existed has no `authorshipMode` key at
 * all (JSON.parse yields `undefined`, not `null` or ""): such a record predates the
 * stage-0 declaration requirement and is treated as implicitly valid, exactly as it
 * was before this field was introduced -- re-validating it against a requirement it
 * was never asked to satisfy would silently invalidate an already-active, PO-signed
 * window. Any record that DOES carry an authorshipMode key -- even a malformed or
 * unrecognised one -- is a record written under this requirement (or a tampered
 * one) and gets the full, strict check; only a genuinely absent field is legacy.
 */
export function validStoredStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (authorshipMode === undefined) return true;
  return validStage0Declaration(authorshipMode, stage0Selfcheck);
}

/**
 * Mandatory, fail-closed re-check: every call into prepare()/install() must state
 * EXPLICITLY who authors the commit under this window. An "elephant-direct"
 * declaration must also state, and actually satisfy, EL-01's own stage-0 fast-path
 * definition -- a declaration that does not qualify is refused outright, it is
 * never merely flagged. Called independently by both prepare() and install() (the
 * same F3 defense-in-depth pattern already used for scope above).
 */
export function assertStage0Declaration(authorshipMode, stage0Selfcheck) {
  if (!validAuthorshipMode(authorshipMode)) {
    fail(
      "GMW-AUTHORSHIP-MODE-INVALID",
      'authorshipMode is required and must be "goldfish-dispatch" or "elephant-direct" -- an explicit, stated declaration of who authors the commit under this window (no implicit default; roles/elephant.md EL-01, backlog/items/2026-08-09-elephant-authored-production-diff-closed-its-own-gating-criterion.md)',
    );
  }
  if (authorshipMode === "elephant-direct") {
    if (!validStage0Selfcheck(stage0Selfcheck)) {
      fail(
        "GMW-STAGE0-SELFCHECK-INVALID",
        'stage0Selfcheck is required for authorshipMode "elephant-direct" and must state { filesChanged, diffLines, touchesTestFile } -- the explicit stage-0 qualification confirmation EL-01 requires before an Elephant session may author the commit itself',
      );
    }
    if (!stage0Qualifies(stage0Selfcheck)) {
      fail(
        "GMW-STAGE0-NOT-QUALIFIED",
        "the declared diff does not meet EL-01's stage-0 fast-path definition under a window (<=3 files, <=60 diff lines, no test-file changes; ADR-0101) -- an Elephant-authored commit to a protected path requires a Goldfish dispatch instead of direct authorship under this window",
      );
    }
  }
}

function validIntentEnvelope(value) {
  return object(value) && object(value.value) && SHA256.test(value.sha256 ?? "");
}

export function validRequest(value) {
  // authorshipMode/stage0Selfcheck are deliberately NOT part of this shape check --
  // exactly like validSubject above only checking scopeRuleIds is an array of strings
  // and leaving closed-set membership to the separate validScope() re-check, the
  // stage-0 declaration's full validation (including its closed-set membership and
  // its business-logic "does it actually qualify" question) is owned exclusively by
  // assertStage0Declaration(), called separately and explicitly in both prepare() and
  // install() (F3 defense in depth) so the two paths report the same specific codes.
  return object(value) && value.schema === GMW_REQUEST_SCHEMA && validSubject(value.subject) && validIntentEnvelope(value.intent);
}

/**
 * The ONE re-derivation of a guard-lift intent from a stored envelope, used by
 * `install`, by `prepare`'s reuse check and by `describeGuardMaintenanceWindowRequest`.
 * `kind`/`decision` are hardcoded, never read from the stored value: a record claiming a
 * different kind simply fails to reproduce its own digest.
 */
export function rebuildGuardLiftIntent(value, subjectSha256) {
  return createPoApprovalIntent({
    kind: "guard-lift",
    featureId: value?.featureId,
    planSha256: value?.planSha256,
    specSha256: value?.specSha256,
    candidate: value?.candidate,
    policyRevision: value?.policyRevision,
    subjectSha256,
    decision: "lift",
  });
}

/** Reads the durable request file if it is present, well-formed and owner-private; null otherwise. */
export function readStoredRequest(path) {
  if (!existsSync(path)) return null;
  try {
    safePrivateFile(path);
    const stored = JSON.parse(readFileSync(path, "utf8"));
    return validRequest(stored) && validScope(stored.subject.scopeRuleIds) ? stored : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------------
// prepare / install / status / cover / close
// ---------------------------------------------------------------------------------

/**
 * True when the request already on disk expresses EXACTLY the intent being prepared
 * again, so re-preparing must hand back the same digest instead of minting a new one
 * (CEREMONY-1 defect B: a signature the PO has already given must not be voided by a
 * second `prepare`, or by anything that happened between the two).
 *
 * Every field the human is shown or that bounds the window is compared: scope, reason,
 * the physical repository, the expiry basis and the absolute signed expiry, plus the
 * whole intent envelope (feature, plan, spec, candidate commit/tree, policy revision)
 * via a full digest re-derivation. Two fields are deliberately NOT compared:
 *   - `nonce`, because it is what would otherwise change on every call, and re-rolling it
 *     for an unchanged intent buys nothing: the absolute signed `expiresAtMs` already
 *     bounds any replay, and install() already documents a repeated install of the same
 *     {request, proof} as safe-by-construction;
 *   - `openingTreeSha256`, because a live-plugin-tree write between two prepares is
 *     exactly the unrelated event that must NOT cost a second signature. It stays bound
 *     in the signed subject (ADR-0058 point 5) as the hash at the moment this intent was
 *     first prepared, and install() records what it observes alongside it.
 * `preparation` is unsigned metadata: tampering with it can only cause a fresh mint or a
 * reuse of a request whose own signed expiry the PO still sees in the confirmation.
 */
export function reusablePreparedRequest({ stored, scopeRuleIds, reason, repoFingerprintSha256, ttlSeconds, intentValue, nowMs }) {
  if (stored === null) return false;
  const subject = stored.subject;
  if (subject.reason !== reason) return false;
  if (subject.repoFingerprintSha256 !== repoFingerprintSha256) return false;
  if (subject.scopeRuleIds.length !== scopeRuleIds.length) return false;
  if (subject.scopeRuleIds.some((id, index) => id !== scopeRuleIds[index])) return false;
  if (!object(stored.preparation) || stored.preparation.ttlSeconds !== ttlSeconds) return false;
  // A signed expiry that has passed, or that install() would now refuse as too far out,
  // can never become a usable window — re-preparing must mint a fresh, clamped one.
  if (!(subject.expiresAtMs > nowMs) || subject.expiresAtMs > nowMs + MAX_WINDOW_TTL_MS) return false;
  const subjectSha256 = sha(subject);
  if (subjectSha256 !== stored.intent.value?.subjectSha256) return false;
  let rebuilt;
  try { rebuilt = rebuildGuardLiftIntent(intentValue, subjectSha256); } catch { return false; }
  return rebuilt.sha256 === stored.intent.sha256;
}

// ---------------------------------------------------------------------------------
// NVA-GMWFIX-3 (PO decision, 2026-08-17, Option A): commit-landing tolerance. Extends
// the file-write idempotency (GMW19/NVA-BL-73) to an actual COMMIT landing between
// prepare and install, PROVIDED every file it touches is provably inside the window's
// own already-signed scope. Positive, narrow proof only -- absence of a counter-example
// is never treated as proof of membership -- and fails closed on any uncertainty at all.
// ---------------------------------------------------------------------------------

/**
 * Mirrors guard-testpath.mjs's own `protectedTestPaths` loader (same config field,
 * same explicit-`id`-else-`TP-<n>` convention, same case-insensitive regex) -- reused
 * rather than reinvented, because a commit-scope check that used a DIFFERENT notion of
 * "what TP-3 protects" than the guard that actually enforces TP-3 would be worse than
 * no check at all. Resolves to the physical config path this repository currently uses;
 * `null` when it cannot be resolved at all. Shared by `captureProtectedTestPatternsSnapshot`
 * (prepare-time, frozen) and `liveProtectedTestPatternsConfigSha256` (install-time,
 * drift-detection only -- see the F2 fix note above `intervenedCommitsStayWithinScope`).
 */
export function resolveGuardConfigPath(rootDir) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir });
    const guardConfigRelPath = authority.status === "ready"
      ? authority.guardConfig
      : (existsSync(join(rootDir, NEUTRAL_GUARD_CONFIG)) ? NEUTRAL_GUARD_CONFIG : LEGACY_GUARD_CONFIG);
    return join(rootDir, guardConfigRelPath);
  } catch { return null; }
}
