// SPDX-License-Identifier: SUL-1.0
// Guard module "worktree-lifecycle-cleanup" (layer 1), split out of worktree-lifecycle.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { CLEANUP_RECEIPT_SCHEMA, WorktreeLifecycleError, assertExistingDirectoryPhysical, canonicalBranchTarget, canonicalJson, cleanupManifestPath, discoverRepository, ensurePrimaryBranchExclude, fail, failWorktreeRecord, gitText, isInside, localRoot, makeParentsPhysical, newWorktreeRecord, nowIso, publishWorktreeRecord, rawSha256, readWorktreeRecords, resolveCommit, runGit, verifyReadyWorktree } from "./worktree-lifecycle-support.mjs";

export const HYGIENE_RECEIPT_SCHEMA = "pipeline.worktree-hygiene-receipt.v1";

const TEMP_TYPES = new Set(["scratch-file", "scratch-directory", "disposable-worktree", "verify-run-directory"]);

const TEMP_CLASSES = new Set(["scratch", "disposable-control", "generated-output", "verify-recovery"]);

const CLEANUP_POLICIES = new Set(["unlink-file", "remove-directory", "remove-worktree"]);

const PROTECTED_CONTENT_CLASSES = new Set(["spec", "prd", "state", "implementation", "unknown"]);

// checkSessionHygiene's `current-worktree-dirty` reason exists for genuinely
// foreign dirty state, not for the scaffolding the Pipeline's own onboarding
// flow (project-onboarding-v3.mjs) generates on a project's normal, expected
// first run. This allowlist is deliberately narrow and sourced from that
// module's own known write targets -- `.claude/**` (freshBaselines(): settings
// .json, pipeline.json, pipeline.yaml), `project/**` (NEUTRAL_CALIBRATION,
// NEUTRAL_MANIFEST, CRITICAL_HUMAN_PROOF_POLICY_PATH, RESUME_HINT_PATH, all
// from project-authority.mjs/critical-human-proof-policy.mjs), `specs/**`
// (onboarding kickoff's own feature spec directories), and the portable
// source file `pipeline.user.yaml` itself. `.codex/**` is deliberately
// excluded: in a host-managed Codex project that tree is host-owned, not
// onboarding-owned, so admitting it here would mask genuinely foreign dirty
// state in exactly the scenario this defect was first observed in. When in
// doubt a path stays OUT of this list -- still-flagging is the safe default.
const ONBOARDING_GENERATED_EXACT_PATHS = new Set(["pipeline.user.yaml"]);

const ONBOARDING_GENERATED_PREFIXES = [".claude/", "project/", "specs/"];

export function createBranchWorktree(startPath, branchOrRef, options = {}) {
  const repo = discoverRepository(startPath, options);
  const mapping = canonicalBranchTarget(repo.primaryRoot, branchOrRef);
  if (existsSync(mapping.target)) fail("WT-TARGET-EXISTS", "canonical branch target already exists");
  runGit(repo.primaryRoot, ["check-ref-format", "--branch", mapping.branch], options);
  runGit(repo.primaryRoot, ["show-ref", "--verify", mapping.fullRef], options);
  const oid = resolveCommit(repo, mapping.fullRef, options);
  makeParentsPhysical(repo.primaryRoot, dirname(mapping.target));
  ensurePrimaryBranchExclude(repo);
  const record = newWorktreeRecord(repo, {
    lifecycle: "persistent-branch",
    physicalPath: mapping.target,
    ref: mapping.fullRef,
    oid,
  }, options.now);
  publishWorktreeRecord(repo, record);
  try {
    // `git worktree add <path> refs/heads/x` may treat the fully qualified ref as
    // a detached commit-ish. The already check-ref-format/show-ref-validated
    // short branch name is required here so Git attaches HEAD to that branch.
    runGit(repo.primaryRoot, ["worktree", "add", mapping.target, mapping.branch], options);
    const verified = verifyReadyWorktree(repo, mapping.target, { oid, ref: mapping.fullRef });
    const ready = { ...record, revision: 1, status: "ready", identity: verified.identity, updatedAt: nowIso(options.now) };
    publishWorktreeRecord(repo, ready);
    return ready;
  } catch (error) {
    failWorktreeRecord(repo, record, error, options.now);
    throw error;
  }
}

function ensureVerifyRunsRoot(repo) {
  const root = resolve(localRoot(repo.commonDir), "verify", "runs");
  let cursor = repo.commonDir;
  for (const segment of relative(repo.commonDir, root).split(sep).filter(Boolean)) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) mkdirSync(cursor, { mode: 0o700 });
    const info = lstatSync(cursor);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(cursor) !== resolve(cursor)) {
      fail("WT-VERIFY-ROOT", "Verify run root contains a non-physical directory");
    }
    if (process.platform === "win32") {
      if (assessWindowsPrivatePath(cursor).status !== "secure") {
        const hardened = hardenWindowsPrivateDirectory(cursor);
        if (hardened.status !== "secure") fail("WT-VERIFY-ROOT", "Verify run root is not owner-private");
      }
    } else if ((info.mode & 0o077) !== 0 || (typeof process.getuid === "function" && info.uid !== process.getuid())) {
      fail("WT-VERIFY-ROOT", "Verify run root is not owner-private");
    }
  }
  return root;
}

export function allowedRootFor(repo, type, path) {
  const physicalTmp = realpathSync(tmpdir());
  const detached = resolve(repo.primaryRoot, "branch", "detached");
  const absolute = resolve(path);
  if (type === "verify-run-directory") {
    const verifyRuns = ensureVerifyRunsRoot(repo);
    if (!isInside(verifyRuns, absolute) || absolute === verifyRuns) {
      fail("WT-VERIFY-ROOT", "Verify run is outside the private Git-common-dir run root");
    }
    return verifyRuns;
  }
  if (type === "disposable-worktree") {
    if (!isInside(detached, absolute) || absolute === detached) fail("WT-TEMP-ROOT", "disposable worktree is outside branch/detached");
    return detached;
  }
  if (!isInside(physicalTmp, absolute) || absolute === physicalTmp) fail("WT-TEMP-ROOT", "scratch resource is outside the physical temporary root");
  return physicalTmp;
}

export function assertTemporaryClassification(resource) {
  if (!TEMP_TYPES.has(resource.type)) fail("WT-TEMP-TYPE", "temporary resource type is unsupported");
  if (!TEMP_CLASSES.has(resource.contentClass) || PROTECTED_CONTENT_CLASSES.has(resource.contentClass)) {
    fail("WT-TEMP-CONTENT", "Specs, PRDs, state and implementation work cannot be temporary resources");
  }
  if (resource.soleCopy !== false) fail("WT-TEMP-SOLE-COPY", "temporary resources must explicitly declare soleCopy:false");
  if (!CLEANUP_POLICIES.has(resource.cleanupPolicy)) fail("WT-TEMP-POLICY", "cleanup policy is unsupported");
  const expectedPolicy = resource.type === "scratch-file" ? "unlink-file"
    : new Set(["scratch-directory", "verify-run-directory"]).has(resource.type) ? "remove-directory" : "remove-worktree";
  if (resource.cleanupPolicy !== expectedPolicy) fail("WT-TEMP-POLICY", "cleanup policy does not match resource type");
}

export function readCanary(resource, canaryRelative) {
  if (resource.type === "scratch-file") {
    if (canaryRelative !== null && canaryRelative !== undefined && canaryRelative !== "") fail("WT-CANARY-PATH", "file canary must be the file itself");
    return { relativePath: null, sha256: rawSha256(readFileSync(resource.physicalPath)) };
  }
  if (typeof canaryRelative !== "string" || !canaryRelative || isAbsolute(canaryRelative)
    || canaryRelative.split(/[\\/]/).some((part) => !part || part === "." || part === "..")) {
    fail("WT-CANARY-PATH", "directory canary must be a safe relative file path");
  }
  const candidate = resolve(resource.physicalPath, canaryRelative);
  if (!isInside(resource.physicalPath, candidate) || !existsSync(candidate)) fail("WT-CANARY-MISSING", "registered canary is missing");
  const stat = lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) fail("WT-CANARY-TYPE", "registered canary must be a single-link regular file");
  return { relativePath: canaryRelative.split(sep).join("/"), sha256: rawSha256(readFileSync(candidate)) };
}

function treeFingerprint(root) {
  const entries = [];
  function visit(current, prefix) {
    for (const name of readdirSync(current).sort()) {
      const path = join(current, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) fail("WT-TEMP-SYMLINK", "temporary directory contains a symlink");
      const rel = prefix ? `${prefix}/${name}` : name;
      if (stat.isDirectory()) {
        entries.push([rel, "directory", stat.mode]);
        visit(path, rel);
      } else if (stat.isFile()) {
        if (stat.nlink !== 1) fail("WT-TEMP-HARDLINK", "temporary directory contains a hard-linked file");
        entries.push([rel, "file", stat.mode, rawSha256(readFileSync(path))]);
      } else {
        fail("WT-TEMP-TYPE", "temporary directory contains an unsupported object");
      }
    }
  }
  visit(root, "");
  return rawSha256(Buffer.from(canonicalJson(entries)));
}

export function resourceFingerprint(resource) {
  if (resource.type === "scratch-file") return rawSha256(readFileSync(resource.physicalPath));
  if (resource.type === "scratch-directory") return treeFingerprint(resource.physicalPath);
  return null;
}

export function assertExistingDirectoryOrFile(path, type) {
  if (!existsSync(path)) fail("WT-TEMP-MISSING", "temporary resource does not exist");
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) fail("WT-TEMP-SYMLINK", "temporary resource is a symlink");
  const expectedDirectory = type !== "scratch-file";
  if (expectedDirectory !== stat.isDirectory() || (!expectedDirectory && !stat.isFile())) {
    fail("WT-TEMP-TYPE", "temporary resource has the wrong physical type");
  }
  if (!expectedDirectory && stat.nlink !== 1) fail("WT-TEMP-HARDLINK", "temporary file must have exactly one hard link");
  return realpathSync(path);
}

export function classifyCleanupFailure(error) {
  return error instanceof WorktreeLifecycleError ? error.code : "WT-INTERNAL";
}

export function sanitizedCleanupReceipt(sessionId, resources, status, now) {
  const outcomes = resources.map((resource) => ({
    resourceId: resource.resourceId,
    type: resource.type,
    classification: resource.contentClass,
    status: resource.status === "removed" ? "removed" : resource.status === "retained" ? "retained" : "blocked",
    code: resource.reason ?? (resource.status === "removed" ? "removed" : resource.status === "retained" ? "WT-VERIFY-RUN-RETAINED" : "WT-CLEANUP-INCOMPLETE"),
  }));
  const retained = outcomes.filter((entry) => entry.status === "retained").length;
  return {
    schema: CLEANUP_RECEIPT_SCHEMA,
    sessionSha256: rawSha256(Buffer.from(sessionId)),
    status,
    counts: {
      registered: outcomes.length,
      removed: outcomes.filter((entry) => entry.status === "removed").length,
      blocked: outcomes.filter((entry) => entry.status === "blocked").length,
      ...(retained === 0 ? {} : { retained }),
    },
    outcomes,
    completedAt: nowIso(now),
  };
}

export function removeRegisteredResource(repo, resource) {
  if (resource.type === "disposable-worktree") {
    runGit(repo.primaryRoot, ["worktree", "remove", resource.physicalPath]);
    if (existsSync(resource.physicalPath)) fail("WT-CLEANUP-FAILED", "Git retained the disposable worktree path");
    const registered = readWorktreeRecords(repo).find(({ record }) => record.physicalPath === resource.physicalPath);
    if (registered) publishWorktreeRecord(repo, {
      ...registered.record,
      revision: registered.record.revision + 1,
      status: "removed",
      identity: null,
      updatedAt: nowIso(),
      reason: null,
    });
  } else if (resource.type === "scratch-file") {
    unlinkSync(resource.physicalPath);
  } else {
    rmSync(resource.physicalPath, { recursive: true, force: false });
  }
}

export function classifyCanonicalWorktree(repo, record) {
  let physical;
  try { physical = realpathSync(record.path); } catch { fail("WT-WORKTREE-MISSING", "registered Git worktree path is missing"); }
  if (physical === repo.primaryRoot) return { lifecycle: "primary", canonical: true };
  if (!isInside(repo.primaryRoot, physical)) return { lifecycle: "external", canonical: false };
  if (record.branch) {
    const expected = canonicalBranchTarget(repo.primaryRoot, record.branch).target;
    return { lifecycle: "persistent-branch", canonical: physical === expected, expected };
  }
  const detachedRoot = resolve(repo.primaryRoot, "branch", "detached");
  const name = basename(physical);
  return {
    lifecycle: "detached-operational",
    canonical: isInside(detachedRoot, physical) && physical !== detachedRoot && /^[a-z0-9][a-z0-9-]{1,39}-[0-9a-f]{12}$/.test(name),
  };
}

// Parses `git status --porcelain=v1 -z` output into the list of paths it
// names. Each ordinary record is `XY PATH\0`; a rename/copy record (status
// letter R or C in either column) additionally carries `ORIG_PATH\0` right
// after it -- both paths are returned so a rename touching a foreign path is
// never hidden behind an onboarding-generated new name (or vice versa).
export function parseStatusPorcelainPaths(raw) {
  const tokens = String(raw ?? "").split("\0");
  const paths = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "") continue;
    const statusCode = token.slice(0, 2);
    paths.push(token.slice(3));
    if ((statusCode[0] === "R" || statusCode[0] === "C") && tokens[index + 1] !== "" && tokens[index + 1] !== undefined) {
      index += 1;
      paths.push(tokens[index]);
    }
  }
  return paths;
}

// True only for a path the Pipeline's own onboarding flow is known to
// generate -- see ONBOARDING_GENERATED_EXACT_PATHS/_PREFIXES above for the
// sourced allowlist and why it stops where it does.
function isOnboardingGeneratedPath(path) {
  if (ONBOARDING_GENERATED_EXACT_PATHS.has(path)) return true;
  return ONBOARDING_GENERATED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function checkSessionHygiene(startPath, fields, options = {}) {
  const repo = discoverRepository(startPath, options);
  const reasons = [];
  const status = runGit(repo.start, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout;
  const dirtyPaths = parseStatusPorcelainPaths(status);
  if (dirtyPaths.some((path) => !isOnboardingGeneratedPath(path))) reasons.push("current-worktree-dirty");
  if (existsSync(cleanupManifestPath(repo, fields.sessionId))) reasons.push("session-manifest-not-drained");
  const records = readWorktreeRecords(repo);
  if (records.some(({ record }) => record.sessionId === fields.sessionId && record.status === "ready" && record.lifecycle === "detached-operational")) {
    reasons.push("owned-temporary-worktree-remains");
  }
  // A stale Git registration remains a hygiene failure, but must not hide
  // the owning session\'s independently observed manifest and residue counts.
  const canonical = [];
  let missingWorktrees = 0;
  for (const record of repo.worktrees) {
    try {
      canonical.push(classifyCanonicalWorktree(repo, record));
    } catch (error) {
      if (!(error instanceof WorktreeLifecycleError) || error.code !== "WT-WORKTREE-MISSING") throw error;
      missingWorktrees += 1;
    }
  }
  if (missingWorktrees > 0) reasons.push("missing-worktree");
  if (canonical.some((entry) => !entry.canonical)) reasons.push("noncanonical-worktree");
  const receipt = {
    schema: HYGIENE_RECEIPT_SCHEMA,
    sessionSha256: rawSha256(Buffer.from(fields.sessionId)),
    ok: reasons.length === 0,
    counts: {
      linkedWorktrees: repo.worktrees.length,
      ...(missingWorktrees === 0 ? {} : { missingWorktrees }),
      noncanonicalWorktrees: canonical.filter((entry) => !entry.canonical).length,
      activeSessionManifests: existsSync(cleanupManifestPath(repo, fields.sessionId)) ? 1 : 0,
      ownedTemporaryResidue: records.filter(({ record }) => record.sessionId === fields.sessionId && record.status === "ready").length,
    },
    reasons,
    checkedAt: nowIso(options.now),
  };
  return receipt;
}

function assertCleanWorktree(path) {
  const dirty = runGit(path, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout;
  const ignored = runGit(path, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z"]).stdout;
  if (String(dirty).length > 0 || String(ignored).length > 0) fail("WT-WORKTREE-DIRTY", "source worktree is dirty, untracked or ignored");
}

export function migrateBranchWorktree(startPath, sourcePath, branchOrRef, options = {}) {
  const repo = discoverRepository(startPath, options);
  const source = assertExistingDirectoryPhysical(sourcePath, "migration source");
  if (source === repo.primaryRoot) fail("WT-MIGRATE-PRIMARY", "primary checkout cannot be migrated");
  const sourceCommon = realpathSync(gitText(source, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  if (sourceCommon !== repo.commonDir) fail("WT-COMMON-DIR-MISMATCH", "migration source belongs to a different repository");
  assertCleanWorktree(source);
  const mapping = canonicalBranchTarget(repo.primaryRoot, branchOrRef);
  if (existsSync(mapping.target)) fail("WT-TARGET-EXISTS", "canonical migration target already exists");
  const sourceRef = gitText(source, ["symbolic-ref", "-q", "HEAD"], { allowNonzero: true });
  if (sourceRef !== mapping.fullRef) fail("WT-REF-MISMATCH", "migration source has the wrong branch");
  const oid = resolveCommit(repo, mapping.fullRef, options);
  if (gitText(source, ["rev-parse", "HEAD"]) !== oid) fail("WT-OID-MISMATCH", "migration source does not match branch OID");
  makeParentsPhysical(repo.primaryRoot, dirname(mapping.target));
  ensurePrimaryBranchExclude(repo);
  const record = newWorktreeRecord(repo, {
    lifecycle: "persistent-branch",
    physicalPath: mapping.target,
    ref: mapping.fullRef,
    oid,
    sourcePath: source,
  }, options.now);
  publishWorktreeRecord(repo, { ...record, status: "migrating" });
  const inject = (step) => { if (options.faultInjector) options.faultInjector(step); };
  try {
    runGit(repo.primaryRoot, ["worktree", "add", "--detach", mapping.target, oid], options);
    inject("target-created");
    verifyReadyWorktree(repo, mapping.target, { oid, ref: null });
    inject("target-verified");
    assertCleanWorktree(source);
    runGit(repo.primaryRoot, ["worktree", "remove", source], options);
    inject("source-removed");
    runGit(mapping.target, ["switch", mapping.branch], options);
    inject("branch-attached");
    const verified = verifyReadyWorktree(repo, mapping.target, { oid, ref: mapping.fullRef });
    const ready = { ...record, revision: 1, status: "ready", sourcePath: null, identity: verified.identity, updatedAt: nowIso(options.now) };
    publishWorktreeRecord(repo, ready);
    return ready;
  } catch (error) {
    failWorktreeRecord(repo, { ...record, status: "migrating" }, error, options.now);
    throw error;
  }
}
