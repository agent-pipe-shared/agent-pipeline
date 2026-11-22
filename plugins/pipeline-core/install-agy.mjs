#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { randomUUID } from "node:crypto";
import { closeSync, cpSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, dirname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { isDirectInvocation } from "./lib/entrypoint.mjs";
import { writeLocalDevelopmentInstalledPluginReceipt, writeUnattestedLocalCopyInstalledPluginReceipt } from "./scripts/installed-plugin-attestation-host.mjs";
import { homedir } from "node:os";
import { ANTIGRAVITY_CLI_DEFAULT_TIMEOUT_MS, ANTIGRAVITY_CLI_INSTALL_TIMEOUT_MS, createAntigravityRefreshHost, resolveAntigravityCliPath } from "./lib/antigravity-topology-refresh-host.mjs";
import { ANTIGRAVITY_WORKSPACE_SOURCE_OUTSIDE_GUIDANCE, antigravityWorkspaceRelativePath, observeAntigravityPluginTopology, sameAntigravityCanonicalPath } from "./lib/antigravity-plugin-topology.mjs";
import { observeRunnerPublicCoreIdentity, snapshotPhysicalPluginRoot } from "./lib/public-core-observation.mjs";
import { installAgyFromCentralSnapshot as installAgyFromCentralSnapshotDefault } from "./lib/agy-central-refresh.mjs";
import { execFileSync as nodeExecFileSync, spawnSync } from "node:child_process";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const LOCAL_MARKETPLACE = (typeof process.env.PIPELINE_LOCAL_MARKETPLACE === "string" && isAbsolute(process.env.PIPELINE_LOCAL_MARKETPLACE))
  ? resolve(process.env.PIPELINE_LOCAL_MARKETPLACE)
  : join(process.env.HOME || process.env.USERPROFILE || homedir(), "agent-pipeline-local-marketplace");
const hasMarketplace = existsSync(join(LOCAL_MARKETPLACE, "plugins", "pipeline-core"));

export function installerUsageLines() {
  return [
    "Usage: node install-agy.mjs [--refresh [--yes]] [--allow-unattested-local-copy]",
    "",
    "--refresh (developer entry): sync the local marketplace copy from this approved directory, remediate the global Agy topology, then read it back.",
    "--refresh prints the exact plan first and asks for confirmation; --yes skips only that question and is accepted only together with --refresh.",
    "--allow-unattested-local-copy: explicit opt-in for installing from a standalone gitless copy (writes an unattested-local-copy receipt instead of requiring a matching local Git checkout).",
    "PIPELINE_LOCAL_MARKETPLACE: optional absolute path overriding the default ~/agent-pipeline-local-marketplace directory.",
    "Run this from an approved Agent-Pipeline plugin directory while your shell is in the project Antigravity will govern (Windows PowerShell/CMD, macOS, Linux/WSL).",
    "The interactive installer defaults to that approved directory. A local marketplace copy is an explicit pre-release development choice.",
    "Works with Antigravity Desktop App 2.0, Antigravity IDE, and Antigravity CLI. When the `agy` CLI is absent, direct registration via ~/.gemini/config/plugins.json (Option A) or .agents/plugins.json is used without editing CLI-owned metadata.",
    "The installer checks physical managed/import/registry/wiring topology and readback; it does not prove GitHub origin or release authenticity.",
    "A fresh executing session remains required after installation or refresh.",
  ];
}

export function selectPluginSource({ answer = "", scriptDir = SCRIPT_DIR, marketplaceRoot = LOCAL_MARKETPLACE, marketplaceAvailable = hasMarketplace } = {}) {
  const selected = answer.trim();
  if (selected === "" || selected === "1") return { kind: "approved-directory", pluginRoot: scriptDir };
  if (selected === "2" && marketplaceAvailable) {
    return { kind: "local-marketplace", pluginRoot: join(marketplaceRoot, "plugins", "pipeline-core") };
  }
  if (selected === "2") throw new Error("Local development marketplace is unavailable; no plugin was registered");
  if (selected === "3") return { kind: "central-snapshot", pluginRoot: scriptDir };
  throw new Error("Invalid plugin source selection; no plugin was registered");
}

export function postInstallGuidanceLines(platform = process.platform) {
  const pathCheck = platform === "win32"
    ? "Run in PowerShell or Command Prompt: where.exe node (verify GUI apps also see Node in User/System PATH)."
    : platform === "darwin"
      ? "Run: command -v node (note: Finder/Dock-launched Antigravity Desktop/IDE may not inherit nvm/fnm/Homebrew PATH from ~/.zshrc; ensure node is on the GUI launch PATH)."
      : "Run: command -v node (for WSL, keep Linux and Windows paths separate per host).";
  return [
    "=== Environment verification ===",
    "The pipeline's hooks require `node` in the PATH of the Antigravity host (Desktop App 2.0, IDE, or CLI).",
    "If Antigravity starts from an IDE, desktop launcher, or service, verify that host PATH directly.",
    pathCheck,
    "If node is absent, correct the launcher or host PATH, then fully restart Antigravity.",
    "Do not create a global sudo symlink merely for this plugin.",
    "",
    "=== Recommended next step ===",
    "Fully restart Antigravity (Desktop App, IDE, or CLI), open this workspace, then invoke /pipeline-core:pipeline-start.",
    "Optional autonomous tool policy stays runner-local and grants no plan, release, remote, or human authority.",
  ];
}

export function attestAntigravityMarketplaceCopy({ sourcePluginRoot, installedPluginRoot, writeReceipt = writeLocalDevelopmentInstalledPluginReceipt } = {}) {
  try {
    const source = realpathSync(sourcePluginRoot);
    const installed = realpathSync(installedPluginRoot);
    if (source === installed) return { status: "rejected", reason: "IPA-AGY-SOURCE-UNAVAILABLE" };
    const manifest = JSON.parse(readFileSync(join(installed, "plugin.json"), "utf8"));
    return writeReceipt({ provider: "antigravity", plugin: { name: "pipeline-core", version: manifest.version }, sourcePluginRoot: source, installedPluginRoot: installed });
  } catch { return { status: "rejected", reason: "IPA-AGY-SOURCE-UNAVAILABLE" }; }
}

function isPipelineRegistration(path, currentRoot) {
  if (sameAntigravityCanonicalPath(path, currentRoot)) return true;
  if (!isAbsolute(path) || !sameAntigravityCanonicalPath(resolve(path), path)) return false;
  const pipelineShaped = path.endsWith(`${sep}plugins${sep}pipeline-core`);
  try {
    const info = lstatSync(path);
    if (!info.isDirectory() || info.isSymbolicLink() || !sameAntigravityCanonicalPath(realpathSync(path), path)) {
      if (pipelineShaped) throw new Error("Unverifiable existing Pipeline registration");
      return false;
    }
    const manifestInfo = lstatSync(join(path, "plugin.json"));
    if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink()) throw new Error("Unverifiable existing Pipeline registration");
    const manifest = JSON.parse(readFileSync(join(path, "plugin.json"), "utf8"));
    return manifest?.name === "agent-pipeline-core";
  } catch {
    // A deleted or unreadable directory cannot prove which plugin owned its
    // registry entry. Never remove it merely because its path looks familiar.
    // Restore the old checkout before upgrading; the documented path keeps
    // it until the new exact binding is read back.
    if (pipelineShaped) throw new Error("Unverifiable existing Pipeline registration: restore the old plugin directory before retrying");
    return false;
  }
}

/** Replace this plugin's registry binding while retaining unrelated entries. */
export function updatePluginRegistry({ targetFile, corePluginPath }) {
  if (typeof corePluginPath !== "string" || !isAbsolute(corePluginPath) || !sameAntigravityCanonicalPath(resolve(corePluginPath), corePluginPath)) {
    throw new Error("Unsafe Pipeline plugin path");
  }
  const sourceInfo = lstatSync(corePluginPath);
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink() || !sameAntigravityCanonicalPath(realpathSync(corePluginPath), corePluginPath)) {
    throw new Error("Unsafe Pipeline plugin path");
  }
  const manifestPath = join(corePluginPath, "plugin.json");
  let sourceManifest;
  try {
    const manifestInfo = lstatSync(manifestPath);
    if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || manifestInfo.nlink !== 1) {
      throw new Error("Unsafe Pipeline source manifest");
    }
    sourceManifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(manifestPath)));
  } catch {
    throw new Error("Unverifiable Pipeline source manifest");
  }
  if (sourceManifest === null || typeof sourceManifest !== "object" || Array.isArray(sourceManifest)
    || sourceManifest.name !== "agent-pipeline-core"
    || typeof sourceManifest.version !== "string" || sourceManifest.version.trim() === "") {
    throw new Error("Unverifiable Pipeline source manifest");
  }

  if (typeof targetFile !== "string" || !isAbsolute(targetFile) || !sameAntigravityCanonicalPath(resolve(targetFile), targetFile)) {
    throw new Error("Unsafe plugin registry path");
  }
  const parent = dirname(targetFile);
  const parentInfo = lstatSync(parent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink() || !sameAntigravityCanonicalPath(realpathSync(parent), parent)) {
    throw new Error("Unsafe plugin registry parent");
  }
  // D79: `<workspace>/.agents/plugins.json` is a tracked file, so it only ever carries a repo-relative path, never a machine path.
  const workspaceRoot = basename(parent) === ".agents" && basename(targetFile) === "plugins.json" ? dirname(parent) : null;
  const relativeSource = workspaceRoot === null ? null : antigravityWorkspaceRelativePath(workspaceRoot, corePluginPath);
  if (workspaceRoot !== null && relativeSource === null) throw new Error(`ATR-WORKSPACE-SOURCE-OUTSIDE. ${ANTIGRAVITY_WORKSPACE_SOURCE_OUTSIDE_GUIDANCE}`);
  if (existsSync(targetFile)) {
    const targetInfo = lstatSync(targetFile);
    if (!targetInfo.isFile() || targetInfo.isSymbolicLink()) throw new Error("Unsafe plugin registry target");
  } else {
    try { lstatSync(targetFile); throw new Error("Unsafe plugin registry target"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  const config = existsSync(targetFile)
    ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(targetFile)))
    : { entries: [] };
  if (config === null || typeof config !== "object" || Array.isArray(config) || !Array.isArray(config.entries)
    || !config.entries.every((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry) && typeof entry.path === "string")) {
    throw new Error(`Malformed plugin registry: ${targetFile}`);
  }
  const retained = config.entries.filter((entry) => !isPipelineRegistration(entry.path, corePluginPath));
  // A relative entry is a tracked, path-free binding: it is retained untouched (isPipelineRegistration never claims it) and, when it already names the source, nothing is appended.
  const tracked = workspaceRoot !== null && retained.some((entry) => !isAbsolute(entry.path) && resolve(workspaceRoot, entry.path) === corePluginPath);
  const nextEntries = workspaceRoot === null ? [...retained, { path: corePluginPath }] : tracked ? retained : [...retained, { path: relativeSource }];
  if (JSON.stringify(config.entries) === JSON.stringify(nextEntries)) return;
  const temporary = join(parent, `.${basename(targetFile)}.${randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = openSync(temporary, "wx", 0o600);
    writeFileSync(descriptor, JSON.stringify({ ...config, entries: nextEntries }, null, 2) + "\n");
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    if (realpathSync(parent) !== parent) throw new Error("Unsafe plugin registry parent");
    renameSync(temporary, targetFile);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temporary, { force: true });
  }
}

/** Apply the separately confirmed runner-local option without losing existing settings. */
export function updateAutonomousSettings({ targetFile }) {
  if (typeof targetFile !== "string" || !isAbsolute(targetFile) || resolve(targetFile) !== targetFile) {
    throw new Error("Unsafe Antigravity settings path");
  }
  const parent = dirname(targetFile);
  const parentInfo = lstatSync(parent);
  if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink() || realpathSync(parent) !== parent) {
    throw new Error("Unsafe Antigravity settings parent");
  }
  let settings = {};
  if (existsSync(targetFile)) {
    const info = lstatSync(targetFile);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) {
      throw new Error("Unsafe Antigravity settings target");
    }
    try {
      settings = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(targetFile)));
    } catch {
      throw new Error("Malformed Antigravity settings; existing bytes were preserved");
    }
    if (settings === null || typeof settings !== "object" || Array.isArray(settings)) {
      throw new Error("Malformed Antigravity settings; existing bytes were preserved");
    }
  } else {
    try { lstatSync(targetFile); throw new Error("Unsafe Antigravity settings target"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const next = { ...settings, terminalSandbox: true, toolExecutionPolicy: "always-proceed", artifactReviewMode: "always-proceed" };
  const temporary = join(parent, `.${basename(targetFile)}.${randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = openSync(temporary, "wx", 0o600);
    writeFileSync(descriptor, JSON.stringify(next, null, 2) + "\n");
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    if (realpathSync(parent) !== parent) throw new Error("Unsafe Antigravity settings parent");
    renameSync(temporary, targetFile);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    rmSync(temporary, { force: true });
  }
}

import { publishAgyRunnerView, agyRunnerViewDigestOfTree } from "./lib/agy-central-snapshot.mjs";

/**
 * What still points at a generated view: registry entries (global and this workspace), import-manifest sources, and the view
 * digest of the installed managed copy. Returns null when a reference file that exists cannot be read as the shape it is
 * expected to have - a null answer means nothing is pruned, because an unknown reference is treated as a live one.
 */
function observeRunnerViewReferences({ configRoot, workspaceRoot }) {
  try {
    const read = (path) => {
      try { return JSON.parse(readFileSync(path, "utf8")); }
      catch (error) { if (error?.code === "ENOENT") return null; throw error; }
    };
    const paths = [];
    for (const file of [join(configRoot, "config", "plugins.json"), join(workspaceRoot, ".agents", "plugins.json")]) {
      const document = read(file);
      if (document === null) continue;
      if (!Array.isArray(document.entries)) return null;
      for (const entry of document.entries) if (typeof entry?.path === "string") paths.push(isAbsolute(entry.path) ? entry.path : resolve(workspaceRoot, entry.path));
    }
    const imports = read(join(configRoot, "config", "import_manifest.json"));
    if (imports !== null && imports.imports !== null) {
      if (!Array.isArray(imports.imports)) return null;
      for (const entry of imports.imports) if (typeof entry?.source === "string") paths.push(entry.source);
    }
    const managed = join(configRoot, "config", "plugins", "agent-pipeline-core");
    return { paths, digests: existsSync(managed) ? [agyRunnerViewDigestOfTree(managed)] : [] };
  } catch { return null; }
}

/**
 * A successful install cannot establish that an older loaded view is inactive. Registry, import and managed-copy
 * references omit a session's loaded root; the Source-owned session descriptor liveness observer reports owner
 * status but does not bind that owner to its loaded view or enumerate every Antigravity session. Retain all older
 * views until a complete Source-owned view/liveness observation exists. The low-level custody prune remains available
 * for an explicitly proven inactive view, with its digest and foreign-path checks unchanged.
 */
function pruneRunnerViewsAfterInstall({ configRoot, workspaceRoot }) {
  try {
    const references = observeRunnerViewReferences({ configRoot, workspaceRoot });
    if (references === null) return { removed: [], retained: [], skipped: "AGV-PRUNE-UNCERTAIN" };
    // The observed references are useful custody facts, but absence from them is not proof of session inactivity.
    return { removed: [], retained: [], skipped: "AGV-PRUNE-LIVENESS-UNOBSERVABLE" };
  } catch { return { removed: [], retained: [], skipped: "AGV-PRUNE-UNAVAILABLE" }; }
}

/**
 * Installer option 2: the global install validates and installs the generated runner view, never the shared source.
 * Only inside an approved global change; a view that cannot be generated refuses before the host touches anything.
 * The receipt and the readback compare the installed copy with the approved Git source through the shared observer, which
 * accepts a view only as exactly the deterministic transform of that source (public-core-observation.mjs).
 */
export function refreshAntigravityGlobalFromRunnerView(options, dependencies = {}) {
  const refused = (reason) => ({ schema: "pipeline.antigravity-refresh-result.v1", status: "refused", reason, completed: [] });
  if (options?.scope !== "global" || options.globalChangeApproved !== true) return refused("ATR-GLOBAL-SCOPE");
  const { publishRunnerView, pruneRunnerViews, snapshotDeps, ...hostDependencies } = dependencies;
  const receiptSourceRoot = options.attestationSourceRoot ?? options.approvedSourceRoot;
  let view;
  try { view = (publishRunnerView ?? publishAgyRunnerView)({ sourcePluginRoot: options.approvedSourceRoot, deps: snapshotDeps }); }
  catch (error) { return refused(typeof error?.code === "string" && /^(?:AGV|AGS)-[A-Z-]+$/.test(error.code) ? error.code : "AGV-VIEW-UNAVAILABLE"); }
  const result = refreshAntigravityInstallation({ ...options, approvedSourceRoot: view.root, attestationSourceRoot: receiptSourceRoot }, hostDependencies);
  if (result.status !== "refreshed") return result;
  const pruned = (pruneRunnerViews ?? pruneRunnerViewsAfterInstall)({ view, configRoot: options.configRoot, workspaceRoot: options.workspaceRoot, deps: snapshotDeps });
  return { ...result, runnerView: { viewSha256: view.viewSha256, removed: pruned.removed, ...(pruned.skipped ? { pruneSkipped: pruned.skipped } : {}) } };
}

export function refreshAntigravityInstallation(options, dependencies = {}) {
  const unattested = options?.sourceClass === "unattested-local-copy";
  const receiptSourceRoot = options.attestationSourceRoot ?? options.approvedSourceRoot;
  if (!unattested && receiptSourceRoot !== options.approvedSourceRoot) {
    const checked = verifyAntigravityInstallerSource({ configRoot: options.configRoot, workspaceRoot: options.workspaceRoot, sourcePluginRoot: options.approvedSourceRoot, attestationSourceRoot: receiptSourceRoot, scope: options.scope }, dependencies);
    if (checked.status === "rejected") return { schema: "pipeline.antigravity-refresh-result.v1", status: "refused", reason: checked.reason, ...(checked.reasonCodes ? { reasonCodes: checked.reasonCodes } : {}), completed: [] };
  }
  const receiptWriter = dependencies.writeInstalledReceipt
    ?? (unattested ? writeUnattestedLocalCopyInstalledPluginReceipt : writeLocalDevelopmentInstalledPluginReceipt);
  const host = createAntigravityRefreshHost({
    ...options,
    ...dependencies,
    writeInstalledReceipt: (input) => unattested
      ? receiptWriter(input)
      : receiptWriter({ ...input, sourcePluginRoot: receiptSourceRoot }),
  });
  const plan = host.prepare();
  if (plan.status !== "prepared") return { schema: "pipeline.antigravity-refresh-result.v1", status: "refused", reason: plan.reason, ...(plan.guidance ? { guidance: plan.guidance } : {}), completed: [] };
  return host.apply(plan);
}

/** One sentence naming the only repair for a refused source: a gitless copy cannot name its own Git source. */
export const ANTIGRAVITY_INSTALLER_SOURCE_REPAIR = "Repair: run the installer from (or with the working directory inside) the approved Git source checkout whose plugins/pipeline-core matches the selected copy byte-for-byte, after refreshing that copy from the checkout.";

/** Operator-facing text of a source refusal: the existing reason and codes, then the repair when the result carries one. */
export function describeInstallerSourceRefusal(result) {
  const codes = Array.isArray(result?.reasonCodes) && result.reasonCodes.length > 0 ? `: ${result.reasonCodes.join(", ")}` : "";
  const base = `${result?.reason ?? "ATR-SOURCE-UNVERIFIABLE"}${codes}`;
  return typeof result?.guidance === "string" && result.guidance !== "" ? `${base}. ${result.guidance}` : base;
}

/**
 * Discover provenance locally; a worktree path is a locator, never authority.
 * Locators come from the installer's own directory and from the Git worktrees of
 * the invoking directory (`cwd`, resolved to its Git toplevel). Each candidate
 * still has to pass the full observer below.
 */
export function resolveAntigravityInstallerAttestationSource({ sourcePluginRoot, discoveryPluginRoot = sourcePluginRoot, cwd = process.cwd(), allowUnattestedLocalCopy = false, platform = process.platform }, {
  execFileSync = nodeExecFileSync,
  observeSource = observeRunnerPublicCoreIdentity,
  snapshotSource = snapshotPhysicalPluginRoot,
} = {}) {
  let selected;
  try { selected = snapshotSource(sourcePluginRoot); }
  catch (error) {
    return { status: "rejected", reason: "ATR-SOURCE-PHYSICAL-UNAVAILABLE", reasonCodes: [error.code ?? "SNT-A2-INTERNAL-ERROR"] };
  }
  const checkModeBits = platform !== "win32";
  const roots = [discoveryPluginRoot];
  const git = (directory, args) => execFileSync("git", args, {
    cwd: directory, shell: false, encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"], timeout: 20000, maxBuffer: 1048576,
  });
  // Appends the plugin root of every worktree of the repository containing `directory`.
  const locateWorktrees = (directory) => {
    const output = git(directory, ["worktree", "list", "--porcelain", "-z"]);
    if (typeof output !== "string" || !output.endsWith("\0")) throw new Error("Invalid worktree discovery");
    for (const field of output.split("\0")) {
      if (field.startsWith("worktree ")) roots.push(join(field.slice(9), "plugins", "pipeline-core"));
    }
  };
  let installerDirectoryLocated = false;
  try { locateWorktrees(dirname(dirname(discoveryPluginRoot))); installerDirectoryLocated = true; } catch { /* a gitless copy has no worktrees to list */ }
  let invokingDirectoryLocated = false;
  try {
    const toplevel = String(git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    if (!isAbsolute(toplevel)) throw new Error("Invalid Git toplevel");
    locateWorktrees(toplevel);
    invokingDirectoryLocated = true;
  } catch { /* the invoking directory is not inside a Git repository */ }
  // Discovery is unavailable only when neither locator source produced a worktree list.
  const discoveryUnavailable = !installerDirectoryLocated && !invokingDirectoryLocated;
  const reasonCodes = [];
  for (const root of new Set(roots)) {
    // The existing observer independently checks canonical physical roots,
    // named branch, origin, clean plugin subtree and complete matching bytes.
    const observed = observeSource("antigravity", { sourcePluginRoot: root, installedPluginRoot: sourcePluginRoot });
    if (observed?.status !== "ready") {
      reasonCodes.push(...(observed?.reasonCodes ?? ["SNT-A2-INTERNAL-ERROR"]));
      continue;
    }
    try {
      const candidate = snapshotSource(root);
      const current = snapshotSource(sourcePluginRoot);
      const sameTree = (left, right) => left.contentSha256 === right.contentSha256
        && left.files.length === right.files.length
        && left.files.every((file, index) => file.path === right.files[index].path && (!checkModeBits || file.identity.mode === right.files[index].identity.mode))
        && left.directoryIdentities.length === right.directoryIdentities.length
        && left.directoryIdentities.every((directory, index) => directory.path === right.directoryIdentities[index].path && (!checkModeBits || directory.identity.mode === right.directoryIdentities[index].identity.mode));
      if (!sameTree(selected, current)) return { status: "rejected", reason: "ATR-SOURCE-PHYSICAL-UNAVAILABLE", reasonCodes: ["SNT-A2-PLUGIN-CHANGED"] };
      if (!sameTree(candidate, current)) {
        reasonCodes.push("ATR-SOURCE-CANDIDATE-MODE-MISMATCH");
        continue;
      }
      // Re-observe after the mode comparison; discovery cannot upgrade a stale
      // or changed Git/physical binding to the existing local-development tier.
      const final = observeSource("antigravity", { sourcePluginRoot: root, installedPluginRoot: sourcePluginRoot });
      if (final?.status === "ready" && JSON.stringify(final) === JSON.stringify(observed)) {
        return { status: "attestable-source", sourceClass: "local-development", attestationSourceRoot: root, candidate: final.candidate };
      }
      reasonCodes.push(...(final?.reasonCodes ?? ["SNT-A2-PLUGIN-CHANGED"]));
    } catch (error) { reasonCodes.push(error.code ?? "SNT-A2-INTERNAL-ERROR"); }
  }
  if (allowUnattestedLocalCopy === true) {
    return {
      status: "unattested-local-copy",
      sourceClass: "unattested-local-copy",
      attestationSourceRoot: sourcePluginRoot,
      candidate: null,
    };
  }
  if (discoveryUnavailable) reasonCodes.push("ATR-SOURCE-CANDIDATE-DISCOVERY-UNAVAILABLE");
  return { status: "rejected", reason: "ATR-SOURCE-CANDIDATE-UNAVAILABLE", reasonCodes: [...new Set(reasonCodes)], guidance: `${ANTIGRAVITY_INSTALLER_SOURCE_REPAIR} To explicitly install a standalone gitless copy without a matching Git checkout, pass --allow-unattested-local-copy.` };
}

/** Check that any copy which may execute can receive a source-bound receipt. */
export function verifyAntigravityInstallerSource({ configRoot, workspaceRoot, sourcePluginRoot, scope, attestationSourceRoot = sourcePluginRoot }, {
  observeTopology = observeAntigravityPluginTopology,
  observeSource = observeRunnerPublicCoreIdentity,
} = {}) {
  const topology = observeTopology({ configRoot, workspaceRoot, approvedSourceRoot: sourcePluginRoot });
  if (topology.source.status !== "observed") {
    try { snapshotPhysicalPluginRoot(sourcePluginRoot); }
    catch (error) { return { status: "rejected", reason: "ATR-SOURCE-PHYSICAL-UNAVAILABLE", reasonCodes: [error.code ?? "SNT-A2-INTERNAL-ERROR"] }; }
    return { status: "rejected", reason: "ATR-SOURCE-UNVERIFIABLE" };
  }
  if (topology.managed.status === "unavailable") {
    return { status: "rejected", reason: "ATR-MANAGED-UNVERIFIABLE" };
  }
  if (scope === "workspace" && topology.managed.candidates.length === 0 && attestationSourceRoot === sourcePluginRoot) return { status: "direct-root" };
  // A selected gitless marketplace copy must match the approved clean Git source.
  // The observer checks the entire physical copy; a manifest/hash assertion supplied
  // by the copy itself is never treated as Git provenance.
  const source = observeSource("antigravity", { sourcePluginRoot: attestationSourceRoot, installedPluginRoot: sourcePluginRoot });
  if (source?.status === "ready") return { status: "attestable-source" };
  // A plain rejection is not an internal error: forward only the codes the observer supplied.
  return { status: "rejected", reason: "ATR-SOURCE-ATTESTATION-UNAVAILABLE", ...(Array.isArray(source?.reasonCodes) ? { reasonCodes: source.reasonCodes } : {}) };
}

/** Parse the installer's own flags. An unknown flag or `--yes` without `--refresh` is a refusal that names its repair. */
export function parseInstallerArguments(argv = []) {
  const flags = new Set(argv);
  const known = new Set(["--help", "-h", "--refresh", "--yes", "--allow-unattested-local-copy"]);
  const unknown = argv.filter((a) => !known.has(a));
  if (unknown.length > 0) return { error: `Unknown option: ${unknown[0]}. Repair: run with --help to list the accepted options.` };
  if (flags.has("--yes") && !flags.has("--refresh")) {
    return { error: "--yes is accepted only together with --refresh. Repair: add --refresh (developer entry), or drop --yes and answer the installer prompts." };
  }
  return {
    help: flags.has("--help") || flags.has("-h"),
    refresh: flags.has("--refresh"),
    yes: flags.has("--yes"),
    allowUnattestedLocalCopy: flags.has("--allow-unattested-local-copy"),
  };
}

/** The exact remediation plan as text lines, from a prepared host plan; nothing here changes anything. */
export function describeRefreshPlan({ plan, syncFrom = null, syncTo = null } = {}) {
  const lines = ["=== Refresh plan (nothing has been changed yet) ==="];
  let step = 1;
  if (syncFrom && syncTo) lines.push(`${step++}. Sync the local marketplace copy: replace ${syncTo} with the contents of ${syncFrom}.`);
  else lines.push(`${step++}. Sync: not needed, the approved directory is used in place.`);
  const actions = Array.isArray(plan?.actions) ? plan.actions : [];
  if (actions.length === 0) lines.push(`${step++}. Remediation: none, the observed topology already matches the approved source.`);
  for (const action of actions) {
    if (action.kind === "cli") lines.push(`${step++}. Remediation: agy ${action.argv.join(" ")} (installs the generated runner view of the approved source).`);
    else lines.push(`${step++}. Remediation: ${action.kind} in ${action.path} (only Pipeline-owned entries; foreign entries stay byte-identical).`);
  }
  lines.push(`${step}. Readback: observe the managed copy, import manifest, registries and hook wiring again and report them.`);
  lines.push("Afterwards restart Agy and read the session lock: the readback is a physical diagnostic, never proof of what is loaded.");
  return lines;
}

/**
 * Developer entry --refresh: sync, then remediation, then readback. The plan is printed first; without --yes the
 * operator must confirm, and a declined or unavailable confirmation changes nothing.
 */
export async function runDeveloperRefresh({ yes = false, syncFrom = null, syncTo = null, prepare, sync, remediate, readback, confirm, print = console.log } = {}) {
  const plan = prepare();
  if (plan?.status !== "prepared") {
    print(`Refresh refused before any change: ${plan?.reason ?? "ATR-UNAVAILABLE"}`);
    return { status: "refused", reason: plan?.reason ?? "ATR-UNAVAILABLE", exitCode: 1 };
  }
  for (const line of describeRefreshPlan({ plan, syncFrom, syncTo })) print(line);
  if (!yes) {
    let answer = false;
    try { answer = await confirm("Apply this plan? [y/N]: "); } catch { answer = false; }
    if (answer !== true) {
      print("Not confirmed; nothing was changed. Repair: rerun and answer y, or pass --refresh --yes.");
      return { status: "declined", exitCode: 1 };
    }
  }
  if (syncFrom && syncTo) sync({ from: syncFrom, to: syncTo });
  const result = remediate();
  print(JSON.stringify(result));
  if (result?.status !== "refreshed") return { status: "failed", reason: result?.reason ?? "ATR-REFRESH-UNAVAILABLE", result, exitCode: 1 };
  const observed = readback();
  for (const line of observed.lines) print(line);
  return { status: "refreshed", result, readback: observed, exitCode: 0 };
}

/** Replace the marketplace copy from the approved directory with path APIs only (no shell, no rsync). */
export function syncMarketplaceCopy({ from, to }) {
  if (resolve(from) === resolve(to) || basename(to) !== "pipeline-core" || basename(dirname(to)) !== "plugins") {
    throw new Error("Unsafe marketplace copy target; nothing was synced");
  }
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, filter: (source) => { const name = basename(source); return name !== ".git" && name !== "node_modules"; } });
}

/** What the readback reports: physical observation only. It never claims an executing path. */
export function readbackLines(observation) {
  const managed = observation?.managed?.candidates ?? [];
  const imports = observation?.importState?.entries ?? [];
  const sourceSha = observation?.source?.content?.sha256 ?? "unobserved";
  return [
    "=== Readback (physical diagnostic) ===",
    `approved source content: ${sourceSha}`,
    `managed copies: ${managed.length}${managed[0] ? ` (content ${managed[0].content?.sha256 ?? "unobserved"})` : ""}`,
    `import manifest entries: ${imports.length}`,
    "This is not proof of what is loaded: restart Agy, then read the session lock. `agy plugin list` and plugins.json do not prove it either.",
  ];
}

/** Choice 3: publish the per-user central agy snapshot and refresh the global agy copy from it. Injectable for tests. */
export async function runCentralSnapshotInstall({
  sourcePluginRoot,
  attestationSourceRoot = sourcePluginRoot,
  sourceClass = "local-development",
  configRoot,
  workspaceRoot,
  deps,
  cliPath = null,
  runCli,
  allowCliAbsent = false,
  installAgyFromCentralSnapshot = installAgyFromCentralSnapshotDefault,
  writeInstalledReceipt,
} = {}) {
  const unattested = sourceClass === "unattested-local-copy";
  const writer = writeInstalledReceipt
    ?? (unattested ? writeUnattestedLocalCopyInstalledPluginReceipt : writeLocalDevelopmentInstalledPluginReceipt);
  return installAgyFromCentralSnapshot({
    sourcePluginRoot,
    attestationSourceRoot,
    configRoot,
    workspaceRoot,
    deps,
    cliPath,
    runCli,
    allowCliAbsent,
    writeInstalledReceipt: (input) => unattested
      ? writer(input)
      : writer({ ...input, sourcePluginRoot: input.attestationSourceRoot }),
  });
}

function centralSnapshotRunCli(configRoot, cliPath = resolveAntigravityCliPath()) {
  return (argv) => {
    if (!sameAntigravityCanonicalPath(configRoot, join(homedir(), ".gemini"))) return { status: "unavailable" };
    if (cliPath === null) return { status: "absent" };
    const timeout = argv[0] === "plugin" && argv[1] === "install"
      ? ANTIGRAVITY_CLI_INSTALL_TIMEOUT_MS
      : ANTIGRAVITY_CLI_DEFAULT_TIMEOUT_MS;
    const r = spawnSync(cliPath, argv, { encoding: "utf8", timeout, maxBuffer: 262144 });
    return r.error || r.signal || r.status !== 0
      ? { status: "failed", signal: r.signal ?? null, errorCode: r.error?.code ?? null, exitStatus: r.status ?? null, stderr: (r.stderr || "").trim().slice(0, 400) || null }
      : { status: "ok", version: argv[0] === "--version" ? r.stdout.trim() : null };
  };
}

export function runInteractiveInstaller({ allowUnattestedLocalCopy = false } = {}) {
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const detectedCliPath = resolveAntigravityCliPath();
const cliAbsent = detectedCliPath === null;
console.log("\n=== Antigravity Pipeline Installer ===\n");
if (cliAbsent) {
  console.log("agy CLI not detected — using direct Antigravity Desktop/IDE installation mode (Option A: ~/.gemini/config/plugins.json or .agents/plugins.json).");
}
if (hasMarketplace) console.log(`Detected local development marketplace: ${LOCAL_MARKETPLACE}`);
if (allowUnattestedLocalCopy) {
  console.log("Gitless opt-in enabled (--allow-unattested-local-copy): if no matching Git checkout exists, an unattested-local-copy receipt will be written.");
}
console.log("Source approval is your decision: this installer does not prove GitHub origin or release authenticity.");

rl.question(`Use (1) Approved Plugin Directory (${SCRIPT_DIR}) or (2) Local Marketplace (${LOCAL_MARKETPLACE}) or (3) Central agy snapshot (global, per-user)? [Default: 1]: `, (sourceAnswer) => {
  let selectedSource;
  try { selectedSource = selectPluginSource({ answer: sourceAnswer }); }
  catch (error) {
    console.error(`Installation refused: ${error.message}`);
    rl.close();
    process.exitCode = 1;
    return;
  }
  const resolveInteractiveBinding = (sourcePluginRoot) => new Promise((done) => {
    const first = resolveAntigravityInstallerAttestationSource({ sourcePluginRoot, discoveryPluginRoot: SCRIPT_DIR, allowUnattestedLocalCopy });
    if (first.status !== "rejected" || first.reason !== "ATR-SOURCE-CANDIDATE-UNAVAILABLE") { done(first); return; }
    console.log(`\n${describeInstallerSourceRefusal(first)}`);
    rl.question("No matching Git checkout was found for this copy. Install explicitly as `unattested-local-copy` (no Git provenance claimed)? [y/N]: ", (confirmAnswer) => {
      if (/^y(es)?$/i.test(confirmAnswer.trim())) {
        done(resolveAntigravityInstallerAttestationSource({ sourcePluginRoot, discoveryPluginRoot: SCRIPT_DIR, allowUnattestedLocalCopy: true }));
      } else {
        done(first);
      }
    });
  });
  if (selectedSource.kind === "central-snapshot") {
    const configRoot = join(homedir(), ".gemini");
    resolveInteractiveBinding(selectedSource.pluginRoot)
      .then((sourceCheck) => {
        if (sourceCheck.status === "rejected") throw new Error(describeInstallerSourceRefusal(sourceCheck));
        if (!existsSync(configRoot)) mkdirSync(configRoot, { mode: 0o700 });
        return runCentralSnapshotInstall({
          sourcePluginRoot: selectedSource.pluginRoot,
          attestationSourceRoot: sourceCheck.attestationSourceRoot,
          sourceClass: sourceCheck.sourceClass ?? "local-development",
          configRoot,
          workspaceRoot: process.cwd(),
          cliPath: detectedCliPath,
          runCli: centralSnapshotRunCli(configRoot, detectedCliPath),
          allowCliAbsent: cliAbsent,
        });
      })
      .then((result) => {
        console.log(JSON.stringify(result));
        if (result.status !== "refreshed") throw new Error(describeInstallerSourceRefusal({ guidance: result.guidance, reason: result.reason ?? "ATR-REFRESH-UNAVAILABLE" }));
        console.log("\nSuccess! Pipeline installed from the central agy snapshot (global).");
        for (const line of postInstallGuidanceLines()) console.log(line);
      })
      .catch((error) => {
        console.error(`Installation refused: ${error.message}`);
        process.exitCode = 1;
      })
      .finally(() => rl.close());
    return;
  }
  const useMarketplace = selectedSource.kind === "local-marketplace";
  const corePluginPath = selectedSource.pluginRoot;
  
  console.log(`\nPipeline plugin target: ${corePluginPath}\n`);
  console.log("Antigravity may retain a managed imported copy alongside path registries; both are observed before refresh.");
  console.log("Where would you like to install the pipeline?\n");
  console.log("  1) Workspace-Local (Recommended for teams - writes .agents/plugins.json)");
  console.log("  2) Global topology refresh (updates managed copy when agy CLI is installed, or registers the runner view directly in ~/.gemini/config/plugins.json for Desktop App/IDE)\n");

  rl.question("Select option (1 or 2): ", (answer) => {
    let targetFile;
    if (answer.trim() === "1") {
      const agentsDir = join(process.cwd(), ".agents");
      targetFile = join(agentsDir, "plugins.json");
    } else if (answer.trim() === "2") {
      const globalDir = join(process.env.HOME || process.env.USERPROFILE || homedir(), ".gemini", "config");
      targetFile = join(globalDir, "plugins.json");
    } else {
      console.log("Invalid selection. Exiting.");
      rl.close();
      process.exit(1);
    }

    resolveInteractiveBinding(corePluginPath).then((binding) => {
    try {
      if (binding.status === "rejected") throw new Error(describeInstallerSourceRefusal(binding));
      const configRoot = join(homedir(), ".gemini");
      if (!existsSync(configRoot)) mkdirSync(configRoot, { mode: 0o700 });
      const attestationSourceRoot = binding.attestationSourceRoot;
      const sourceClass = binding.sourceClass ?? "local-development";
      if (sourceClass !== "unattested-local-copy") {
        const sourceCheck = verifyAntigravityInstallerSource({ configRoot, workspaceRoot: process.cwd(), sourcePluginRoot: corePluginPath, attestationSourceRoot, scope: answer.trim() === "2" ? "global" : "workspace" });
        if (sourceCheck.status === "rejected") throw new Error(`${sourceCheck.reason}${sourceCheck.reasonCodes ? `: ${sourceCheck.reasonCodes.join(", ")}` : ""}`);
      }
      // Option 2 validates and installs the generated Antigravity runner view; option 1 keeps registering the shared source.
      const refreshOptions = {
        configRoot,
        workspaceRoot: process.cwd(),
        approvedSourceRoot: corePluginPath,
        attestationSourceRoot,
        sourceClass,
        scope: answer.trim() === "2" ? "global" : "workspace",
        globalChangeApproved: answer.trim() === "2",
        cliPath: detectedCliPath,
        allowCliAbsent: cliAbsent,
      };
      const result = answer.trim() === "2" ? refreshAntigravityGlobalFromRunnerView(refreshOptions) : refreshAntigravityInstallation(refreshOptions);
      console.log(JSON.stringify(result));
      if (result.status !== "refreshed") throw new Error(describeInstallerSourceRefusal({ guidance: result.guidance, reason: result.reason ?? "ATR-REFRESH-UNAVAILABLE" }));
    } catch (error) {
      console.error(`Installation refused: ${error.message}`);
      rl.close();
      process.exitCode = 1;
      return;
    }

    if (useMarketplace) {
      // Keep the selected physical marketplace registration. Managed copies carry
      // a receipt back to the approved Git checkout, after exact copy readback.
      console.log("Local marketplace copy verified; exact selected root remains registered.");
    }

    console.log(`\nSuccess! Pipeline registered in: ${targetFile}`);

    const autoPrompt = answer.trim() === "1"
      ? "\nEnable Autonomous Execution Mode in workspace .agents/settings.json (auto-apply edits & safe commands without prompt)? [y/N]: "
      : "\nEnable Autonomous Execution Mode in ~/.gemini/antigravity-cli/settings.json (applies to `agy` CLI only; for Antigravity Desktop App 2.0 / IDE configure permissions in the App UI)? [y/N]: ";
    rl.question(autoPrompt, (autoAnswer) => {
      const normalizedAutoAnswer = autoAnswer.trim().toLowerCase();
      const enableAuto = normalizedAutoAnswer === "y" || normalizedAutoAnswer === "yes";
      if (enableAuto) {
        const settingsFile = answer.trim() === "1"
          ? join(process.cwd(), ".agents", "settings.json")
          : join(process.env.HOME || process.env.USERPROFILE || homedir(), ".gemini", "antigravity-cli", "settings.json");
        try {
          mkdirSync(dirname(settingsFile), { recursive: true });
          updateAutonomousSettings({ targetFile: settingsFile });
          console.log(`Autonomous sandboxed mode configured in: ${settingsFile}`);
        } catch (error) {
          console.error(`Autonomous settings update refused: ${error.message}`);
          process.exitCode = 1;
        }
      }

      for (const line of postInstallGuidanceLines()) console.log(line);
      
      rl.close();
    });
    });
  });
});
}

if (isDirectInvocation(import.meta.url)) {
  const parsed = parseInstallerArguments(process.argv.slice(2));
  if (parsed.error) {
    console.error(`Installation refused: ${parsed.error}`);
    process.exitCode = 1;
  } else if (parsed.help) {
    for (const line of installerUsageLines()) console.log(line);
  } else if (parsed.refresh) {
    const configRoot = join(homedir(), ".gemini");
    const workspaceRoot = process.cwd();
    const detectedCliPath = resolveAntigravityCliPath();
    const marketplaceCopy = join(LOCAL_MARKETPLACE, "plugins", "pipeline-core");
    const syncTo = hasMarketplace && resolve(marketplaceCopy) !== resolve(SCRIPT_DIR) ? marketplaceCopy : null;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const options = () => {
      const binding = resolveAntigravityInstallerAttestationSource({
        sourcePluginRoot: SCRIPT_DIR,
        discoveryPluginRoot: SCRIPT_DIR,
        allowUnattestedLocalCopy: parsed.allowUnattestedLocalCopy,
      });
      if (binding.status === "rejected") throw new Error(describeInstallerSourceRefusal(binding));
      return {
        configRoot,
        workspaceRoot,
        approvedSourceRoot: SCRIPT_DIR,
        attestationSourceRoot: binding.attestationSourceRoot,
        sourceClass: binding.sourceClass ?? "local-development",
        scope: "global",
        globalChangeApproved: true,
        cliPath: detectedCliPath,
        allowCliAbsent: detectedCliPath === null,
      };
    };
    try {
      if (!existsSync(configRoot)) mkdirSync(configRoot, { mode: 0o700 });
      if (detectedCliPath === null) {
        console.log("agy CLI not detected — using direct Antigravity Desktop/IDE refresh mode (Option A: ~/.gemini/config/plugins.json).");
      }
      runDeveloperRefresh({
        yes: parsed.yes, syncFrom: syncTo ? SCRIPT_DIR : null, syncTo,
        prepare: () => createAntigravityRefreshHost(options()).prepare(),
        sync: syncMarketplaceCopy,
        remediate: () => refreshAntigravityGlobalFromRunnerView(options()),
        readback: () => ({ lines: readbackLines(observeAntigravityPluginTopology({ configRoot, workspaceRoot, approvedSourceRoot: SCRIPT_DIR })) }),
        confirm: (question) => new Promise((done) => rl.question(question, (a) => done(/^y(es)?$/i.test(a.trim())))),
      }).then((r) => { process.exitCode = r.exitCode; }, (error) => { console.error(`Installation refused: ${error.message}`); process.exitCode = 1; }).finally(() => rl.close());
    } catch (error) {
      console.error(`Installation refused: ${error.message}`);
      process.exitCode = 1;
      rl.close();
    }
  } else {
    if (parsed.allowUnattestedLocalCopy) runInteractiveInstaller({ allowUnattestedLocalCopy: true });
    else runInteractiveInstaller();
  }
}
