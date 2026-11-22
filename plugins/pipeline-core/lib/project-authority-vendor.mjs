// SPDX-License-Identifier: SUL-1.0
// Guard module "project-authority-vendor" (layer 1), split out of project-authority.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { sha, realRoot, projectPath } from "./project-authority-read.mjs";

export const PROJECT_AUTHORITY_VENDOR_SYNC_SCHEMA = "pipeline.project-authority-vendor-sync.v1";

const VENDOR_SYNC_PLANS = new WeakMap();

const MODULE_PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The one vendored destination `loadedPackageEvidence()` compares against,
 * stated once.  For a real root, `projectPath(root, VENDORED_PACKAGE_PATH)`
 * returns the identical absolute path that function computes itself as
 * `join(destination, "plugins", "pipeline-core")`.
 */
const VENDORED_PACKAGE_PATH = "plugins/pipeline-core";

/**
 * The `loadedPackageEvidence()` failures an explicit vendored-package sync can
 * repair.  Every other failure (malformed manifest, symlinked destination) is
 * reported as `PA-VENDOR-COPY-UNKNOWN` and must NOT be offered the sync as its
 * remedy: those are not a missing copy, they are a broken one.
 *
 * STALE is included alongside MISSING deliberately, not by omission: a sync
 * only ever overwrites a LOCAL, gitignored, untracked copy with the package
 * that is already loaded and executing in this very session (source is
 * re-read at apply time, never taken from the plan -- see
 * `applyVendoredPackageSync`).  It cannot turn an untrusted package into a
 * trusted one; it only re-proves that the local copy matches what is already
 * running.  A destination holding TRACKED project bytes is refused
 * unconditionally regardless of this list (`vendoredPackageWriteEvidence`),
 * so a deliberately pinned, committed vendored copy is never a sync target.
 */
export const SELF_HEALABLE_VENDOR_PROVENANCE_CODES = Object.freeze(["PA-VENDOR-COPY-MISSING", "PA-VENDOR-COPY-STALE"]);

export const VENDOR_PROVENANCE_CODES = new Map([
  ["destination package is missing", "PA-VENDOR-COPY-MISSING"],
  ["loaded and destination packages differ", "PA-VENDOR-COPY-STALE"],
]);

const stableJson = (value) => JSON.stringify(value);

// Inventory only closed regular files below the loaded package.  Symlinks,
// device nodes and path escapes are refused so a receipt cannot attest to a
// caller-selected/private source tree.
function packageInventory(root) {
  const base = realpathSync(root);
  const entries = [];
  const walk = (dir, prefix = "") => {
    for (const name of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix ? `${prefix}/${name.name}` : name.name;
      const full = join(dir, name.name);
      if (name.isSymbolicLink()) throw new Error("package inventory contains a symbolic link");
      if (name.isDirectory()) walk(full, rel);
      else if (name.isFile()) entries.push({ path: rel, sha256: sha(readFileSync(full)), byteLength: readFileSync(full).length });
      else throw new Error("package inventory contains a non-regular file");
    }
  };
  walk(base);
  const digest = sha(Buffer.from(entries.map((entry) => `${entry.path}\0${entry.sha256}\0${entry.byteLength}`).join("\n")));
  return { digest, entries };
}

export function loadedPackageEvidence(destination) {
  try {
    const manifestPath = join(MODULE_PLUGIN_ROOT, ".codex-plugin", "plugin.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!manifest || typeof manifest !== "object" || typeof manifest.version !== "string" || !manifest.version) throw new Error("plugin manifest is invalid");
    const sourceInventory = packageInventory(MODULE_PLUGIN_ROOT);
    const destinationRoot = join(destination, "plugins", "pipeline-core");
    if (!existsSync(destinationRoot)) throw new Error("destination package is missing");
    const destinationInventory = packageInventory(destinationRoot);
    if (sourceInventory.digest !== destinationInventory.digest) throw new Error("loaded and destination packages differ");
    return {
      loadedPackageRoot: MODULE_PLUGIN_ROOT,
      manifestVersion: manifest.version,
      manifestSha256: sha(Buffer.from(JSON.stringify(manifest))),
      packageSha256: sourceInventory.digest,
      compatibility: "byte-identical-self-application",
      operation: "adopt-existing-neutral",
    };
  } catch (error) { return { error: error.message }; }
}

export function planSignature(plan) { return stableJson(plan); }

/*
 * Vendored-package sync.
 *
 * `loadedPackageEvidence()` proves package provenance by comparing the loaded
 * package against a byte-identical copy at `<root>/plugins/pipeline-core`.  A
 * project that installs this plugin through the standard marketplace mechanism
 * loads it from the marketplace cache and structurally never has that copy, so
 * its provenance is permanently `unavailable` and the mixed-authority migration
 * path is permanently unreachable.  This pair is the explicit repair: it
 * provisions exactly that copy, as a plan the operator can read and an apply
 * they must activate -- never a silent background write, and never a second,
 * weaker provenance rule.  The gate itself is untouched.
 *
 * The copy is deliberately NOT journalled like the five authority TARGETS.  It
 * holds no project bytes, is disposable, and is exactly reconstructible from
 * the loaded package, so an interrupted copy needs no preimage and no rollback:
 * a partial copy simply fails `loadedPackageEvidence()`'s digest comparison --
 * fail-closed, indistinguishable from having no copy at all -- until the same
 * command is run again.
 */
function loadedPackageManifest() {
  // A second, local read of the manifest `loadedPackageEvidence()` also reads.
  // That function is a fixed provenance contract and is deliberately not
  // refactored to share this; the duplication is three lines and it keeps the
  // gate's own code byte-unchanged.
  const manifest = JSON.parse(readFileSync(join(MODULE_PLUGIN_ROOT, ".codex-plugin", "plugin.json"), "utf8"));
  if (!manifest || typeof manifest !== "object" || typeof manifest.version !== "string" || !manifest.version) throw new Error("plugin manifest is invalid");
  return manifest;
}

function vendorSyncResult(status, extra = {}) { return { schema: PROJECT_AUTHORITY_VENDOR_SYNC_SCHEMA, status, requiresExplicitActivation: true, ...extra }; }

function vendorSyncAuthenticated(plan) {
  try {
    const remembered = VENDOR_SYNC_PLANS.get(plan);
    return remembered && planSignature(plan) === remembered.signature ? remembered : null;
  } catch { return null; }
}

/**
 * May this root receive the vendored copy?  Two questions, both answered by Git
 * rather than guessed, both fail-closed:
 *
 * 1. Does the destination hold TRACKED files?  Then those bytes are the
 *    project's own, whatever the directory is named, and a sync would delete
 *    committed content.  Refuse; this is never repaired on the project's behalf.
 * 2. Would the copied files be ignored?  Asked about a path INSIDE the
 *    destination, not the destination itself: the recommended rule
 *    `/plugins/pipeline-core/` is directory-only, and `git check-ignore` cannot
 *    match a directory-only rule against a directory that does not exist yet
 *    (measured) -- which is precisely the state a marketplace consumer is in
 *    before its first sync.  A contained path answers the question that
 *    actually matters, "will the bytes I am about to write dirty this
 *    repository?", for the anchored-directory and anchored-flat rule shape
 *    alike.
 *
 * A tracked destination is reported even when an ignore rule also exists: git
 * reports a tracked path as not-ignored, so without question 1 that project
 * would be told to edit a `.gitignore` that is already correct.
 */
function vendoredPackageWriteEvidence(root, spawn = spawnSync) {
  const run = (args) => spawn("git", args, { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });
  const tracked = run(["ls-files", "--", VENDORED_PACKAGE_PATH]);
  if (!isSuccessfulSpawn(tracked)) return { status: "unavailable", reason: "git tracking evidence for the vendored package path is unavailable" };
  if (String(tracked.stdout ?? "").trim().length > 0) return { status: "tracked", reason: `${VENDORED_PACKAGE_PATH} holds tracked project files; a sync would replace committed bytes` };
  const ignored = run(["check-ignore", "--quiet", "--", `${VENDORED_PACKAGE_PATH}/.codex-plugin/plugin.json`]);
  if (isSuccessfulSpawn(ignored)) return { status: "ignored" };
  if (ignored.status === 1 && (ignored.error === undefined || ignored.error === null || ignored.error?.code === "EPERM")) {
    return { status: "not-ignored", reason: `add /${VENDORED_PACKAGE_PATH}/ to this project's .gitignore, then plan the sync again` };
  }
  if (ignored.error || ignored.status === null || ignored.status === undefined) return { status: "unavailable", reason: "git ignore evidence for the vendored package path is unavailable" };
  return { status: "unavailable", reason: "git ignore evidence for the vendored package path is unavailable" };
}

function vendoredDestination(root) {
  // `projectPath` refuses a symlinked component and a path escape; its return
  // value for a real root is `join(root, "plugins", "pipeline-core")`, the exact
  // path `loadedPackageEvidence()` compares against.
  const destinationRoot = projectPath(root, VENDORED_PACKAGE_PATH);
  if (!existsSync(destinationRoot)) return { destinationRoot, state: "missing", digest: null };
  return { destinationRoot, state: "present", digest: packageInventory(destinationRoot).digest };
}

function isLoadedPackage(destinationRoot) {
  try { return realpathSync(destinationRoot) === realpathSync(MODULE_PLUGIN_ROOT); }
  catch { return false; }
}

// Copy exactly the files `packageInventory()` admitted.  Its walk is the single
// refusal for symlinks and non-regular files in the source tree, and driving
// the copy from its entry list keeps the copier and the digest from ever
// disagreeing about what the package is.
function copyPackage(sourceRoot, destinationRoot, inventory) {
  const base = realpathSync(sourceRoot);
  mkdirSync(destinationRoot, { recursive: true });
  for (const entry of inventory.entries) {
    const parts = entry.path.split("/");
    const target = join(destinationRoot, ...parts);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(base, ...parts), target);
  }
}

function appendVendoredLocalExclude(root, spawn = spawnSync) {
  const common = spawn("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8", shell: false, timeout: 5000 });
  if (!isSuccessfulSpawn(common)) throw new Error("git common dir is unavailable for local exclude");
  const rawCommon = String(common.stdout ?? "").trim();
  if (!rawCommon) throw new Error("git common dir is empty");
  const commonDir = isAbsolute(rawCommon) ? resolve(rawCommon) : resolve(root, rawCommon);
  const commonStat = lstatSync(commonDir);
  if (!commonStat.isDirectory() || commonStat.isSymbolicLink()) throw new Error("git common dir is unsafe");
  const infoDir = join(commonDir, "info");
  if (!existsSync(infoDir)) mkdirSync(infoDir, { recursive: true, mode: 0o700 });
  const infoStat = lstatSync(infoDir);
  if (!infoStat.isDirectory() || infoStat.isSymbolicLink()) throw new Error("git info directory is unsafe");
  const excludePath = join(infoDir, "exclude");
  let existing = "";
  if (existsSync(excludePath)) {
    const exStat = lstatSync(excludePath);
    if (!exStat.isFile() || exStat.isSymbolicLink()) throw new Error("git info/exclude is unsafe");
    existing = readFileSync(excludePath, "utf8");
  }
  const rule = `/${VENDORED_PACKAGE_PATH}/`;
  const lines = existing.split(/\r?\n/u).map((l) => l.trim());
  if (!lines.includes(rule)) {
    const prefix = existing.length === 0 || existing.endsWith("\n") ? existing : `${existing}\n`;
    const next = `${prefix}${rule}\n`;
    const tmp = `${excludePath}.pipeline-${process.pid}.tmp`;
    writeFileSync(tmp, next, { mode: 0o600 });
    renameSync(tmp, excludePath);
  }
}

/** Preview the vendored copy `loadedPackageEvidence()` requires; never writes. */
export function planVendoredPackageSync({ rootDir = process.cwd(), ensureLocalExclude = false } = {}) {
  let root;
  try { root = realRoot(rootDir); } catch (error) { return vendorSyncResult("invalid-root", { diagnostics: [error.message], targets: [] }); }
  let source;
  let manifestVersion;
  try { source = packageInventory(MODULE_PLUGIN_ROOT); manifestVersion = loadedPackageManifest().version; }
  catch (error) { return vendorSyncResult("invalid-source", { diagnostics: [error.message], targets: [] }); }
  const loaded = { operation: "sync-vendored-package", destinationRoot: VENDORED_PACKAGE_PATH, packageSha256: source.digest, manifestVersion, fileCount: source.entries.length };
  let destination;
  try { destination = vendoredDestination(root); }
  catch (error) { return vendorSyncResult("invalid-destination", { ...loaded, diagnostics: [error.message], targets: [] }); }
  // Self-application: the loaded package IS the destination.  Already current by
  // construction, and nothing here may ever remove it.
  if (destination.state === "present" && isLoadedPackage(destination.destinationRoot)) {
    return vendorSyncResult("noop", { ...loaded, diagnostics: ["the loaded package is the destination"], targets: [] });
  }
  if (destination.digest === source.digest) return vendorSyncResult("noop", { ...loaded, targets: [] });
  const evidence = vendoredPackageWriteEvidence(root);
  if (evidence.status === "tracked") return vendorSyncResult("tracked-destination", { ...loaded, code: "PA-VENDOR-COPY-TRACKED", diagnostics: [evidence.reason], targets: [] });
  const localExcludeRequired = evidence.status === "not-ignored" && ensureLocalExclude === true;
  if (evidence.status === "not-ignored" && !localExcludeRequired) return vendorSyncResult("gitignore-required", { ...loaded, code: "PA-VENDOR-COPY-NOT-IGNORED", diagnostics: [evidence.reason], targets: [] });
  if (evidence.status !== "ignored" && !localExcludeRequired) return vendorSyncResult("ignore-evidence-unavailable", { ...loaded, code: "PA-VENDOR-COPY-IGNORE-EVIDENCE-UNAVAILABLE", diagnostics: [evidence.reason], targets: [] });
  const targets = [
    ...(localExcludeRequired ? [{ path: ".git/info/exclude", kind: "git-local-exclude", action: "append-vendored-ignore" }] : []),
    { path: VENDORED_PACKAGE_PATH, kind: "vendored-package", action: destination.state === "missing" ? "create-vendored-package" : "replace-vendored-package" },
  ];
  const plan = vendorSyncResult("ready", {
    ...loaded,
    destinationState: destination.state,
    destinationSha256: destination.digest,
    ...(localExcludeRequired ? { localExcludeRequired: true } : {}),
    targets,
    activation: { required: true, command: "vendor-sync --activate", vendoredCopyReplaced: destination.state === "present" },
  });
  VENDOR_SYNC_PLANS.set(plan, {
    root,
    signature: planSignature(plan),
    destinationRoot: destination.destinationRoot,
    destinationState: destination.state,
    destinationSha256: destination.digest,
    packageSha256: source.digest,
    localExcludeRequired,
  });
  return plan;
}

/**
 * Write the vendored copy under an unchanged, authenticated plan.
 *
 * The source is re-read HERE rather than taken from the plan: a plan may
 * predate a plugin update, and the copy is only useful if it matches the
 * package loaded at this moment -- that is the exact comparison
 * `loadedPackageEvidence()` will make afterwards.  The receipt therefore
 * reports the digest that was actually written, not the planned one.
 *
 * `interruptAfterCopy` is a test seam, the same one `applyProjectAuthority-
 * Migration`'s `interruptAfterRename` is: it exists so the readback below can
 * be proven to be real.  It can neither select the source nor move the
 * destination.
 */
export function applyVendoredPackageSync(plan, { rootDir = process.cwd(), activate = false, interruptAfterCopy } = {}) {
  const state = vendorSyncAuthenticated(plan);
  if (!state || plan.status !== "ready") return vendorSyncResult("rejected", { reason: "unauthenticated or changed vendored package sync plan" });
  if (!activate) return vendorSyncResult("activation-required", { reason: "explicit activation required" });
  try {
    const root = realRoot(rootDir);
    if (root !== state.root) throw new Error("sync root differs from the authenticated plan root");
    const destination = vendoredDestination(root);
    if (destination.destinationRoot !== state.destinationRoot) throw new Error("vendored package destination differs from the authenticated plan destination");
    if (destination.state !== state.destinationState || destination.digest !== state.destinationSha256) throw new Error("vendored package destination changed since planning");
    if (destination.state === "present" && isLoadedPackage(destination.destinationRoot)) throw new Error("the loaded package is the destination");
    let evidence = vendoredPackageWriteEvidence(root);
    if (evidence.status === "not-ignored" && state.localExcludeRequired === true) {
      appendVendoredLocalExclude(root);
      evidence = vendoredPackageWriteEvidence(root);
    }
    if (evidence.status !== "ignored") throw new Error(evidence.reason);
    const source = packageInventory(MODULE_PLUGIN_ROOT);
    const manifestVersion = loadedPackageManifest().version;
    if (destination.state === "present") rmSync(destination.destinationRoot, { recursive: true, force: true });
    copyPackage(MODULE_PLUGIN_ROOT, destination.destinationRoot, source);
    if (interruptAfterCopy?.({ destinationRoot: VENDORED_PACKAGE_PATH, fileCount: source.entries.length })) throw new Error("interrupted after the vendored package copy");
    if (packageInventory(destination.destinationRoot).digest !== source.digest) throw new Error("vendored package readback failed");
    const provenance = loadedPackageEvidence(root);
    if (provenance.error) throw new Error(`vendored package provenance readback failed: ${provenance.error}`);
    VENDOR_SYNC_PLANS.delete(plan);
    return vendorSyncResult("applied", {
      operation: "sync-vendored-package",
      destinationRoot: VENDORED_PACKAGE_PATH,
      packageSha256: provenance.packageSha256,
      manifestVersion,
      fileCount: source.entries.length,
      targets: [VENDORED_PACKAGE_PATH],
    });
  } catch (error) { return vendorSyncResult("rejected", { reason: error.message }); }
}
