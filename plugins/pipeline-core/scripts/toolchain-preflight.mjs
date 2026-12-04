#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Capability-completeness projection (AC10, CYB-2G) -------------------------
 *
 * `evaluateCapabilityCompleteness(preflightResult, requiredCapabilities)`
 * (defined below, after `runToolchainPreflight()`) is a pure, read-only
 * derivation over an ALREADY-COMPUTED `runToolchainPreflight()` output. It
 * never probes, never touches the filesystem or git, and never re-runs any
 * check -- it only reads `preflightResult.results` (the tool -> status array
 * `runToolchainPreflight()` already produced) plus the caller-supplied list
 * of required `cap.*` ids. `preflightResult` is exactly the object
 * `runToolchainPreflight()` returns (or an equivalently shaped fixture).
 *
 * Tool -> capability-root mapping (CYB-1F Section 3 frozen thirteen roots;
 * only the roots an actual `FIXED_TOOLS` scanner backs today are reachable):
 *   gitleaks     -> cap.secrets
 *   osv-scanner  -> cap.sca
 *   semgrep      -> cap.sast
 *   trivy        -> cap.iac (C29e; probed only where the tracked files hold infrastructure or container files)
 * `node` and `git` are toolchain prerequisites, not security capabilities,
 * and are excluded from the capability-level report entirely. `license-check`
 * is a catalog CONTROL, not a capability family (CYB-1F F-4, ratified
 * 2026-07-25) -- it never receives a cap.* required/missing/unsupported/
 * available/optional verdict. Its own readiness is surfaced only through the
 * informative `licenseControl` field on the report (design-latitude call for
 * this task: an informative field, not simply omitted, so a caller can still
 * see whether the license-check control is ready without ever mistaking it
 * for a capability-root verdict).
 *
 * Five-state decision logic. Every candidate `cap.*` id (the union of the
 * caller's `requiredCapabilities` and every `cap.*` root the preflight result
 * has information about) is classified by a 2x3 matrix over
 * (listed-by-caller? x underlying-tool-readiness):
 *
 *   |                  | tool ready | tool exists, not ready | no tool maps |
 *   | ---------------- | ---------- | ----------------------- | ------------ |
 *   | in requiredCaps  | required   | missing                 | unsupported  |
 *   | not in requiredCaps | available | optional              | (omitted)    |
 *
 *   - "required": in the caller's list and the mapped tool's status is
 *     "ready".
 *   - "missing": in the caller's list, a tool maps to it, but that tool's
 *     status is anything other than "ready" (binary_missing, not_required
 *     because the scanner is disabled in the manifest, incompatible_version,
 *     probe_error, etc).
 *   - "unsupported": in the caller's list, but no known tool maps to this
 *     cap.* root at all in this codebase today.
 *   - "available": NOT in the caller's list, a tool maps to it, and the
 *     preflight result shows that tool is "ready".
 *   - "optional": NOT in the caller's list, a tool maps to it, and the
 *     preflight result has information about it (a status other than the
 *     baseline "not_required") but that status is not "ready".
 *   - (omitted): NOT in the caller's list AND (no tool maps to it, OR the
 *     mapped tool's status is absent/"not_required", i.e. the preflight has
 *     no information about it at all) -- dropped from the report entirely
 *     rather than surfaced as a sixth "not-applicable" verdict.
 */
import { spawnSyncClosed as spawnSync } from "../lib/sync-process.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadManifest } from "../lib/manifest.mjs";
import { resolveSecurityGateMode } from "../lib/security-completeness-gate.mjs";
import { hasPackageSourceFiles } from "../lib/sbom-close.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority.mjs";
import { probeGitleaks } from "./security-readiness/gitleaks-readiness.mjs";
import { probeOsvScanner } from "./security-readiness/osv-scanner-readiness.mjs";
import { probeSemgrep } from "./security-readiness/semgrep-readiness.mjs";
import { probeTrivy, TRIVY_REQUIRED_FLAGS } from "./security-readiness/trivy-readiness.mjs";
import { trivyTriggerFiles, triggerCount, isInstalled as trivyInstalled } from "./security-adapters/trivy.mjs";
import { isInstalled as gitleaksInstalled } from "./security-adapters/gitleaks.mjs";
import { isInstalled as osvScannerInstalled } from "./security-adapters/osv-scanner.mjs";
import { isInstalled as semgrepInstalled } from "./security-adapters/semgrep.mjs";
import { assessTrustedExecutablePath, untrustedToolFix } from "../lib/trusted-tool-resolution.mjs";
import { buildHandle, executableIdentity, resolveSystemExecutable, resolveTrustedSystemExecutable, runProbe, sha256 } from "./tool-identity.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { meetsVersionFloor, toolchainDocAnchor, toolchainDocPointer, toolchainEntry } from "../lib/toolchain-registry.mjs";
import { readToolDeferral } from "../lib/toolchain-deferrals.mjs";

export const TOOLCHAIN_SCHEMA = "pipeline.toolchain-preflight.v1";
export const FIXED_TOOLS = Object.freeze(["node", "git", "gitleaks", "osv-scanner", "semgrep", "license-check", "trivy"]);
const KNOWN_SCANNERS = new Set(["gitleaks", "osv-scanner", "semgrep", "license-check", "trivy"]);
const STATUS_PRECEDENCE = Object.freeze(["execution_environment", "untrusted_path", "binary_missing", "input_missing", "probe_timeout", "probe_error", "incompatible_version", "incompatible_capability"]);
const REQUIRED_CAPABILITIES = Object.freeze({ gitleaks: ["--source", "--report-format", "--report-path", "--no-banner", "--exit-code"], "osv-scanner": ["--format", "recursive-source"], semgrep: ["--json", "--config"], trivy: [...TRIVY_REQUIRED_FLAGS] });
const GUIDANCE = Object.freeze({
  linux: { node: "Install a Node.js release that meets the pipeline minimum from the platform package policy.", git: "Install Git with rev-parse and diff support.", gitleaks: "Install a compatible Gitleaks binary in a recognized system, ~/.local/bin, or ~/go/bin location.", "osv-scanner": "Install a supported OSV-Scanner major release in a recognized system, ~/.local/bin, or ~/go/bin location.", semgrep: "Install Semgrep with pipx or place a compatible binary in a recognized location.", "license-check": "Create the configured allowlist and third-party-licenses.json as regular files.", trivy: "Install a compatible Trivy binary in a recognized system or ~/.local/bin location." },
  darwin: { node: "Install a Node.js release that meets the pipeline minimum through the managed macOS toolchain.", git: "Install Xcode Command Line Tools or managed Git.", gitleaks: "Install managed Gitleaks.", "osv-scanner": "Install a managed OSV-Scanner of the supported major release.", semgrep: "Install managed Semgrep.", "license-check": "Create the configured license inputs.", trivy: "Install managed Trivy." },
  win32: { node: "Install a Node.js release that meets the pipeline minimum through the managed Windows toolchain.", git: "Install Git for Windows.", gitleaks: "Install managed Gitleaks.", "osv-scanner": "Install a managed OSV-Scanner of the supported major release.", semgrep: "Install managed Semgrep.", "license-check": "Create the configured license inputs.", trivy: "Install a compatible trivy.exe in a recognized location." },
  unsupported: { node: "Use a supported linux, darwin, or win32 runner.", git: "Use a supported linux, darwin, or win32 runner.", gitleaks: "Use a supported runner.", "osv-scanner": "Use a supported runner.", semgrep: "Use a supported runner.", "license-check": "Use a supported runner.", trivy: "Use a supported runner." },
});
const INSTALLER_NAMES = Object.freeze(["apt-get", "brew", "go", "pipx", "sudo", "winget"]);

// Capability contract (W7-2): the preflight names the tool, the probe that proves it present and the kind of
// source the human uses. It emits no command string, no sudo and no pinned version; the human installs, then
// re-reads the preflight. Installer discovery (INSTALLER_NAMES) is still read but no longer shapes a command.
const PROBES = Object.freeze({ node: "node --version", git: "git --version", gitleaks: "gitleaks version", "osv-scanner": "osv-scanner --version", semgrep: "semgrep --version", trivy: "trivy --version" });
const SOURCE_HINTS = Object.freeze({
  linux: { node: "the distribution package source or the official Node.js download page", git: "the distribution package source", gitleaks: "the official Gitleaks release page or a trusted package source", "osv-scanner": "the official OSV-Scanner release page or a trusted package source", semgrep: "the official Semgrep page or an isolated pipx environment", trivy: "the official Trivy release page with its checksums file" },
  darwin: { node: "the managed macOS package source or the official Node.js download page", git: "Xcode Command Line Tools or a managed package source", gitleaks: "a managed macOS package source or the official Gitleaks release page", "osv-scanner": "a managed macOS package source or the official OSV-Scanner release page", semgrep: "a managed macOS package source or an isolated pipx environment", trivy: "a managed macOS package source or the official Trivy release page" },
  win32: { node: "the official Node.js download page or a managed Windows package source", git: "the official Git for Windows page", gitleaks: "the official Gitleaks release page", "osv-scanner": "the official OSV-Scanner release page", semgrep: "the official Semgrep page or an isolated pipx environment", trivy: "the official Trivy release page with its checksums file" },
});
function attendedContract(platform, tool) {
  const probe = PROBES[tool];
  if (probe === undefined) return null;
  const source = SOURCE_HINTS[platform]?.[tool] ?? "the vendor's official page";
  const scannerNote = ["gitleaks", "osv-scanner", "semgrep", "trivy"].includes(tool) ? " npm is not an approved installer for these scanners." : "";
  return `Capability contract for ${tool}: probe: ${probe}; source: ${source}. Run the install yourself, then re-read the preflight; the preflight installs nothing and emits no command.${scannerNote}`;
}

function semver(value) { const match = typeof value === "string" && value.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/); return match ? match.slice(1, 4).map(Number) : null; }
function result(tool, status, observed = {}) {
  return { tool, status, version: observed.handle?.version ?? null, capabilities: observed.handle?.capabilities ?? [], preparedHandleDigest: status === "ready" ? observed.handle.digest : null, guidance: null };
}
// C30J-J19: the same two steps the scan takes before it reports `SKIPPED untrusted_path` -- the adapter's own PATH discovery, then the one trust rule
// (assessTrustedExecutablePath). A tool the resolver did not find that the PATH holds at a refused location is installed-but-untrusted, with its fix.
const ADAPTER_INSTALLED = Object.freeze({ gitleaks: gitleaksInstalled, "osv-scanner": osvScannerInstalled, semgrep: semgrepInstalled, trivy: trivyInstalled });
function untrustedFixOf(tool, platform, deps) {
  // A mocked foreign platform never reads this host's PATH.
  const find = deps.findInstalledFn ?? (platform === process.platform ? (name) => ADAPTER_INSTALLED[name](process.env) : () => ({ installed: false }));
  const found = find(tool);
  if (found?.installed !== true || typeof found.path !== "string") return null;
  const assessed = (deps.assessExecutableFn ?? assessTrustedExecutablePath)(found.path, { platform });
  return assessed?.ok === false && assessed.status === "untrusted_path" ? untrustedToolFix(tool, found.path, { platform }) : null;
}
function actionableResult(entry, platform, installers = new Set(), untrustedFixes = {}) {
  const prerequisiteMissing = !["ready", "not_required"].includes(entry.status);
  const hostBoundaryFailure = ["execution_environment", "probe_timeout", "probe_error"].includes(entry.status);
  const installCommand = null;
  const contract = ["binary_missing", "incompatible_version", "incompatible_capability"].includes(entry.status)
    ? attendedContract(platform, entry.tool)
    : null;
  const affectedClaim = hostBoundaryFailure
    ? `Toolchain readiness for ${entry.tool} was not observed at the current execution boundary.`
    : prerequisiteMissing
    ? entry.status === "input_missing"
      ? `Security readiness cannot be claimed until the configured inputs for ${entry.tool} exist.`
    : entry.status === "untrusted_path"
      ? `Security readiness cannot be claimed because ${entry.tool} resolved to an untrusted path.`
    : entry.tool === "license-check"
      ? "Security readiness cannot be claimed until the configured license inputs exist."
      : entry.tool === "node" || entry.tool === "git"
        ? `Pipeline verification cannot be claimed until ${entry.tool} is installed and compatible.`
        : `Security readiness cannot be claimed until ${entry.tool} is installed.`
    : null;
  const baseGuidance = hostBoundaryFailure
    ? `Rerun the no-flag setup or self-application preflight through the host-authorized local read-only boundary; do not reinstall ${entry.tool} from this result.`
    : entry.status === "untrusted_path"
      ? untrustedFixes[entry.tool] ?? `Use a direct .exe for ${entry.tool} in a named Windows system root; wrappers, user, repository, and temporary paths are not accepted.`
    : prerequisiteMissing
    ? entry.status === "input_missing"
      ? `Create the configured project inputs required by ${entry.tool}.`
      : GUIDANCE[platform][entry.tool]
    : null;
  // C28e: a missing or incompatible tool also names its section of docs/toolchain.md, where the install route for each platform stands; the
  // pointer itself holds no command and no version number (W7-2).
  const docPointer = contract === null ? null : toolchainDocPointer(entry.tool);
  const installerGuidance = contract === null ? "" : ` ${contract}${docPointer === null ? "" : ` ${docPointer}`}`;
  return {
    ...entry,
    affectedClaim,
    installCommand,
    installAttempted: false,
    guidance: `${baseGuidance ?? ""}${installerGuidance}`.trim(),
  };
}
function readyCompatibility(tool, observed) {
  if (!observed.ok) return result(tool, observed.status ?? "probe_error", observed);
  const parsed = semver(observed.handle.version);
  // C28e: the major-version floors come from the one tool registry (lib/toolchain-registry.mjs), which also writes docs/toolchain.md.
  if (tool === "node" && !meetsVersionFloor("node", parsed)) return result(tool, "incompatible_version", observed);
  if (tool === "git" && (!parsed || !["object-format", "diff-paths"].every((capability) => observed.handle.capabilities.includes(capability)))) return result(tool, parsed ? "incompatible_capability" : "incompatible_version", observed);
  if (tool === "gitleaks" && !parsed) return result(tool, "incompatible_version", observed);
  if (tool === "osv-scanner" && !meetsVersionFloor("osv-scanner", parsed)) return result(tool, "incompatible_version", observed);
  if (tool === "semgrep" && !parsed) return result(tool, "incompatible_version", observed);
  if (tool === "trivy" && !parsed) return result(tool, "incompatible_version", observed);
  const required = REQUIRED_CAPABILITIES[tool] ?? [];
  if (!required.every((capability) => observed.handle.capabilities.includes(capability))) return result(tool, "incompatible_capability", observed);
  return result(tool, "ready", observed);
}
function defaultNodeProbe({ now = new Date() } = {}) {
  const observed = executableIdentity(process.execPath); if (!observed.ok) return observed;
  return { ok: true, status: "ready", handle: buildHandle("node", observed.identity, process.versions.node, ["spawn-shell-false"], now.toISOString()) };
}
export function defaultGitProbe({ rootDir, tempDir, now = new Date(), platform = process.platform } = {}, { runProbeFn = runProbe, resolveExecutableFn = resolveTrustedSystemExecutable } = {}) {
  const resolved = resolveExecutableFn("git", { platform });
  const path = typeof resolved === "string" ? resolved : resolved?.ok ? resolved.path : null;
  if (path === null) return { ok: false, status: typeof resolved === "object" ? resolved.status ?? "probe_error" : "binary_missing" };
  const observed = executableIdentity(path); if (!observed.ok) return observed;
  const probeOptions = { cwd: rootDir, tempDir, acceptSuccessfulEperm: true };
  const versionResult = runProbeFn(observed.identity.realPath, ["--version"], probeOptions); if (!versionResult.ok) return versionResult;
  const match = versionResult.stdout.match(/git version (\d+\.\d+\.\d+)/);
  const capabilities = [];
  if (runProbeFn(observed.identity.realPath, ["rev-parse", "--show-object-format"], probeOptions).ok) capabilities.push("object-format");
  if (runProbeFn(observed.identity.realPath, ["diff", "--name-only", "HEAD", "HEAD", "--"], probeOptions).ok) capabilities.push("diff-paths");
  return { ok: true, status: "ready", handle: buildHandle("git", observed.identity, match?.[1] ?? null, capabilities, now.toISOString()) };
}
/**
 * The exact candidate this probe observed. An identity attestation that does not say
 * WHICH tree it probed cannot be consumed as gate evidence (ADR-0051 candidate
 * binding); an unavailable or dirty repository yields null rather than a guess.
 */
function probedCandidate(rootDir) {
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", shell: false, timeout: 5000 });
    return isSuccessfulSpawn(result) ? String(result.stdout).trim() : null;
  };
  const commit = git(["rev-parse", "HEAD"]);
  const tree = git(["rev-parse", "HEAD^{tree}"]);
  const status = spawnSync("git", ["status", "--porcelain=v1"], { cwd: rootDir, encoding: "utf8", shell: false, timeout: 5000 });
  if (!commit || !tree || !/^[0-9a-f]{40,64}$/u.test(commit) || !/^[0-9a-f]{40,64}$/u.test(tree)) return null;
  if (!isSuccessfulSpawn(status) || String(status.stdout).length !== 0) return null;
  return { commit, tree };
}

function manifestDigest(rootDir) {
  const { path } = resolveAuthorityArtifactPath("manifest", { rootDir });
  if (!existsSync(path)) return null;
  try { return createHash("sha256").update(readFileSync(path)).digest("hex"); } catch { return null; }
}
function platformName(value) { return ["linux", "darwin", "win32"].includes(value) ? value : "unsupported"; }
function resolvedTool(resolver, tool, platform) { const resolved = resolver(tool, { platform }); if (typeof resolved === "string") return { ok: true, path: resolved }; if (resolved === null || resolved === undefined) return { ok: false, status: "binary_missing" }; return resolved.ok === true && typeof resolved.path === "string" ? { ok: true, path: resolved.path } : { ok: false, status: resolved.status ?? "probe_error" }; }
function licenseProbe(rootDir, manifest, now) {
  const policyRoot = manifest.governance?.policies_path;
  const paths = [typeof policyRoot === "string" ? join(rootDir, policyRoot, "license-allowlist.json") : null, join(rootDir, "third-party-licenses.json")];
  for (const path of paths) {
    if (path === null) return { ok: false, status: "input_missing" };
    try { const info = lstatSync(path); if (info.isSymbolicLink() || !info.isFile()) return { ok: false, status: "input_missing" }; }
    catch { return { ok: false, status: "input_missing" }; }
  }
  const identity = { realPath: "internal:license-check", device: "internal", inode: "internal", size: paths.reduce((sum, path) => sum + lstatSync(path).size, 0), mtimeNs: "not-applicable", sha256: sha256(Buffer.concat(paths.map((path) => readFileSync(path)))) };
  return { ok: true, status: "ready", handle: buildHandle("license-check", identity, process.versions.node, ["regular-license-inputs"], now.toISOString()) };
}
function overallStatus(results, invalidManifest, unsupported) {
  if (invalidManifest) return { ok: false, code: "TCP-MANIFEST-INVALID", status: "invalid_manifest" };
  if (unsupported) return { ok: false, code: "TCP-UNSUPPORTED-SCANNER", status: "unsupported_scanner" };
  for (const status of STATUS_PRECEDENCE) if (results.some((entry) => entry.status === status)) return { ok: false, code: `TCP-${status.toUpperCase().replaceAll("_", "-")}`, status };
  return { ok: true, code: "TCP-READY", status: "ready" };
}

/** The binary scanners the close reads as enabled when the manifest names no entry for them (security-scan-cli-support.mjs `DEFAULT_ENABLED`). */
export const CLOSE_DEFAULT_ENABLED_SCANNERS = Object.freeze(["gitleaks", "osv-scanner", "semgrep", "trivy"]);

/** The git-tracked files of the project (null when they cannot be listed, or when `rootDir` is not the top of a Git work tree), as the Trivy trigger walk lists them. */
function gitTrackedFiles(rootDir) {
  const run = (args) => { try { return spawnSync("git", ["-C", rootDir, ...args], { encoding: "utf8", shell: false, timeout: 30_000, maxBuffer: 256 * 1024 * 1024 }); } catch { return null; } };
  const top = run(["rev-parse", "--show-toplevel"]);
  if (top === null || !isSuccessfulSpawn(top)) return null;
  try { if (realpathSync(String(top.stdout).trim()) !== realpathSync(rootDir)) return null; } catch { return null; }
  const listing = run(["ls-files", "-z", "--cached"]);
  return listing !== null && isSuccessfulSpawn(listing) ? String(listing.stdout).split("\0").filter((entry) => entry !== "") : null;
}

/**
 * C75 GW-17 (PO tile 2026-12-02): the applicability input `repo.hasPackageSources` of the SCA control, decided from the tracked files (the names
 * lib/sbom-close.mjs reads). Files that cannot be listed leave the input absent, so the control stays unknown and required (fail closed).
 */
export function packageSourcesInputFromFiles(rootDir, deps = {}) {
  let tracked = null;
  try { tracked = (deps.trackedFilesFn ?? gitTrackedFiles)(resolve(rootDir)); } catch { tracked = null; }
  return Array.isArray(tracked) ? { "repo.hasPackageSources": hasPackageSourceFiles(tracked) } : {};
}

/**
 * C75 GW-17: the manifest as the close reads it. The close treats an absent scanner entry as enabled (`isScannerEnabled`), while this preflight
 * probes only entries that say `enabled: true`; onboarding seeds no `security.scanners` block, so the plan and implementation entry check stayed
 * silent about an osv-scanner the close then required. This fills the absent entries the close's way; an explicit `enabled` value, an absent or
 * invalid manifest, a manifest without a security gate, and every other key stay as they are. osv-scanner (cap.sca) is filled only when the project
 * carries package sources (`rootDir` given and `repo.hasPackageSources` decided false leaves its entry absent); an explicit `enabled: true` still probes.
 */
export function manifestWithCloseScannerDefaults(manifestResult, rootDir = null, deps = {}) {
  if (manifestResult?.status !== "ok" || manifestResult.manifest === null || typeof manifestResult.manifest !== "object") return manifestResult;
  const manifest = manifestResult.manifest;
  // The close's capability plan is active only with a declared security gate whose mode resolves to blocking (capabilityPlanFacts,
  // resolveSecurityGateMode); otherwise nothing is filled.
  if (manifest.gates?.security === undefined || resolveSecurityGateMode(manifest) !== "blocking") return manifestResult;
  const noPackageSources = rootDir !== null && packageSourcesInputFromFiles(rootDir, deps)["repo.hasPackageSources"] === false;
  const scanners = { ...(manifest.security?.scanners ?? {}) };
  for (const tool of CLOSE_DEFAULT_ENABLED_SCANNERS) {
    if (typeof scanners[tool]?.enabled === "boolean" || (tool === "osv-scanner" && noPackageSources)) continue;
    scanners[tool] = { ...(scanners[tool] ?? {}), enabled: true };
  }
  return { ...manifestResult, manifest: { ...manifest, security: { ...(manifest.security ?? {}), scanners } } };
}

export function runToolchainPreflight({ rootDir, manifestResult = null, platform = process.platform, tempDir = "/tmp" } = {}, deps = {}) {
  const root = realpathSync(resolve(rootDir));
  const loaded = manifestResult ?? loadManifest(root);
  const selectedPlatform = platformName(platform);
  const baseResults = Object.fromEntries(FIXED_TOOLS.map((tool) => [tool, result(tool, "not_required")]));
  const handles = {};
  if (loaded.status === "invalid") {
    const overall = overallStatus(Object.values(baseResults), true, false);
    return { schema: TOOLCHAIN_SCHEMA, ...overall, candidate: probedCandidate(root), manifest: { status: "invalid", digest: manifestDigest(root) }, securityGate: "blocking", platform: selectedPlatform, results: FIXED_TOOLS.map((tool) => actionableResult(baseResults[tool], selectedPlatform)), preparedHandles: handles, exitCode: 2 };
  }
  const now = deps.now ?? new Date();
  const nodeObserved = (deps.probeNodeFn ?? defaultNodeProbe)({ rootDir: root, tempDir, now });
  const gitObserved = (deps.probeGitFn ?? defaultGitProbe)({ rootDir: root, tempDir, now, platform }, { resolveExecutableFn: deps.resolveTrustedExecutableFn ?? resolveTrustedSystemExecutable });
  baseResults.node = readyCompatibility("node", nodeObserved); if (baseResults.node.status === "ready") handles.node = nodeObserved.handle;
  baseResults.git = readyCompatibility("git", gitObserved); if (baseResults.git.status === "ready") handles.git = gitObserved.handle;
  const manifest = loaded.status === "ok" ? loaded.manifest : null;
  const gateMode = manifest?.gates?.security?.mode ?? "blocking";
  const enabled = Object.entries(manifest?.security?.scanners ?? {}).filter(([, config]) => config?.enabled === true).map(([name]) => name).sort();
  const unsupported = enabled.some((name) => !KNOWN_SCANNERS.has(name));
  const probes = { gitleaks: probeGitleaks, "osv-scanner": probeOsvScanner, semgrep: probeSemgrep, trivy: probeTrivy, ...(deps.scannerProbes ?? {}) };
  const resolver = deps.resolveExecutableFn ?? resolveTrustedSystemExecutable;
  const installerResolver = deps.resolveInstallerFn ?? resolveSystemExecutable;
  const installers = new Set(INSTALLER_NAMES.filter((name) => installerResolver(name, { platform }) !== null));
  // C29e (ADR-0103): Trivy is needed only where the tracked files hold infrastructure or container files, the same rule the close scan applies
  // (security-adapters/trivy.mjs trivyTriggerFiles). Without one it stays not_required; a tree whose applicability cannot be decided is a probe error.
  const untrustedFixes = {};
  let trivyApplicable = false;
  if (enabled.includes("trivy")) {
    const triggers = (deps.trivyTriggerFilesFn ?? trivyTriggerFiles)(root);
    if (triggers?.error) baseResults.trivy = result("trivy", "probe_error");
    else trivyApplicable = triggerCount(triggers) > 0;
  }
  for (const tool of ["gitleaks", "osv-scanner", "semgrep", "trivy"]) {
    if (!enabled.includes(tool)) continue;
    if (tool === "trivy" && !trivyApplicable) continue;
    let trusted = resolvedTool(resolver, tool, platform);
    if (!trusted.ok && trusted.status === "binary_missing") {
      const fix = untrustedFixOf(tool, platform, deps);
      if (fix !== null) { untrustedFixes[tool] = fix; trusted = { ok: false, status: "untrusted_path" }; }
    }
    const observed = !trusted.ok ? trusted : probes[tool]({ executablePath: trusted.path, rootDir: root, tempDir }, { now });
    baseResults[tool] = readyCompatibility(tool, observed); if (baseResults[tool].status === "ready") handles[tool] = observed.handle;
  }
  if (enabled.includes("license-check")) {
    const observed = licenseProbe(root, manifest, now); baseResults["license-check"] = observed.ok ? result("license-check", "ready", observed) : result("license-check", observed.status);
    if (observed.ok) handles["license-check"] = observed.handle;
  }
  const overall = overallStatus(Object.values(baseResults), false, unsupported);
  const exitCode = overall.ok ? 0 : gateMode === "blocking" ? 2 : gateMode === "warn" ? 1 : 0;
  return {
    schema: TOOLCHAIN_SCHEMA, ...overall,
    candidate: probedCandidate(root),
    manifest: { status: loaded.status, digest: manifestDigest(root) },
    securityGate: gateMode,
    platform: selectedPlatform,
    results: FIXED_TOOLS.map((tool) => actionableResult(baseResults[tool], selectedPlatform, installers, untrustedFixes)),
    preparedHandles: handles,
    exitCode,
  };
}

export const CAPABILITY_TOOL_ROOTS = Object.freeze({ gitleaks: "cap.secrets", "osv-scanner": "cap.sca", semgrep: "cap.sast", trivy: "cap.iac" });

export function evaluateCapabilityCompleteness(preflightResult, requiredCapabilities) {
  if (!preflightResult || !Array.isArray(preflightResult.results)) throw new TypeError("evaluateCapabilityCompleteness: preflightResult.results must be the results array produced by runToolchainPreflight()");
  if (!Array.isArray(requiredCapabilities) || !requiredCapabilities.every((id) => typeof id === "string")) throw new TypeError("evaluateCapabilityCompleteness: requiredCapabilities must be a string[] of cap.* ids");
  const statusByTool = new Map(preflightResult.results.map((entry) => [entry.tool, entry.status]));
  const toolByCapability = new Map(Object.entries(CAPABILITY_TOOL_ROOTS).map(([tool, capability]) => [capability, tool]));
  const requiredSet = new Set(requiredCapabilities);
  const discovered = new Set([...toolByCapability.keys()].filter((capability) => {
    const status = statusByTool.get(toolByCapability.get(capability));
    return status !== undefined && status !== "not_required";
  }));
  const candidates = [...new Set([...requiredSet, ...discovered])].sort();
  const capabilities = candidates.map((capability) => {
    const tool = toolByCapability.get(capability) ?? null;
    const isRequired = requiredSet.has(capability);
    if (tool === null) return { capability, status: "unsupported", tool: null };
    const ready = statusByTool.get(tool) === "ready";
    return { capability, status: isRequired ? (ready ? "required" : "missing") : (ready ? "available" : "optional"), tool };
  });
  const licenseStatus = statusByTool.get("license-check");
  const licenseControl = licenseStatus === undefined ? null : { control: "license-check", status: licenseStatus, note: "catalog control (CYB-1F F-4), not a cap.* capability-root verdict" };
  return { schema: "pipeline.capability-completeness.v1", capabilities, licenseControl };
}

/**
 * Environment readiness report (Spec 22.7, R7-7, T16) -------------------------
 *
 * ONE read-only report of the eight closed environment findings. Each finding has
 * exactly the closed fields `findingId`, `status` (ok | repairable | attended |
 * unknown), `cause` (bounded, path-redacted) and `repair` (a `nextAction` envelope
 * for `repairable`, an attended-prerequisite object for `attended`; both allowed for
 * `unknown`; `null` only for `ok`). The report is NON-GATING: it never throws on a
 * finding, never changes `runToolchainPreflight()`'s result and adds no blocking
 * readiness status. Every finding is produced by a probe; `deps.findingProbes[id]`
 * replaces the default probe of that id only, which is both the fixture seam and the
 * registration point for the R7-2/R7-3/R7-5 probes that own the last three ids.
 *
 * The three signing findings are the R7-6 findings of `probeSigningReadiness()`
 * (po-human-approval.mjs), embedded as they are returned; this report re-implements
 * none of that probe. Known-bad Git is the data table below.
 */
export const ENVIRONMENT_READINESS_SCHEMA = "pipeline.environment-readiness.v1";
export const GIT_HOOKS_REPAIR_SCHEMA = "pipeline.git-hooks-repair.v1";
export const ENVIRONMENT_FINDING_IDS = Object.freeze(["git-version", "signing-toolchain", "po-key-directory", "trust-anchor-match", "git-hooks", "bound-paths-tracked", "orphan-descriptors", "approval-verifiable", "scanner-gitleaks", "scanner-osv-scanner", "scanner-semgrep"]);
const FINDING_STATES = Object.freeze(["ok", "repairable", "attended", "unknown"]);
const HOST_BOUNDARY_STATES = new Set(["execution_environment", "probe_timeout", "probe_error"]);
const MAX_CAUSE_CHARS = 400;
const MANDATORY_HOOK_IDS = Object.freeze(["pre-push-hook", "pre-commit-hook", "commit-msg-hook"]);
const HOOK_INSTALLERS = Object.freeze({ "pre-push-hook": "./pre-push-hook-install.mjs", "pre-commit-hook": "./pre-commit-hook-install.mjs", "commit-msg-hook": "./commit-msg-hook-install.mjs" });
const PATH_TOKEN = /(?:[A-Za-z]:[\\/]|(?<![\w.:-])[\\/](?=[\w.~-]))[^\s"'`<>|;,)]*/gu;

/** Known-bad Git builds: id, version pattern, upstream reference, fixed version, repair. Data, not code. */
export const KNOWN_BAD_GIT = Object.freeze([Object.freeze({
  id: "git-for-windows-2.56.0-global-config-nul",
  versionPattern: "^2\\.56\\.0\\.windows\\.1$",
  upstream: "git-for-windows/git#6449",
  fixedVersion: "2.56.0.windows.2",
  repair: Object.freeze({
    kind: "attended-prerequisite",
    prerequisite: "git-for-windows-update",
    summary: "update Git for Windows to 2.56.0.windows.2 or later in your own terminal (this build rejects the NUL spelling of GIT_CONFIG_GLOBAL that hardened git spawns use), then re-run the readiness report.",
  }),
})]);

export function matchKnownBadGit(version, table = KNOWN_BAD_GIT) {
  if (typeof version !== "string" || version.length === 0 || version.length > 64) return null;
  return table.find((entry) => { try { return new RegExp(entry.versionPattern, "u").test(version); } catch { return false; } }) ?? null;
}

const attendedPrerequisite = (prerequisite, summary) => ({ kind: "attended-prerequisite", prerequisite, summary });

/** Bounded, path-redacted cause text: the repository root in every spelling first, then any absolute path. */
export function sanitizeFindingCause(cause, rootDir) {
  const roots = new Set();
  let real = null;
  try { real = realpathSync(resolve(rootDir)); } catch { /* the root may be gone; the given spelling still redacts */ }
  for (const base of [rootDir, resolve(String(rootDir ?? ".")), real]) {
    if (typeof base !== "string" || base === "") continue;
    for (const form of [base, base.replaceAll("\\", "/"), base.replaceAll("\\", "\\\\")]) roots.add(form);
  }
  let text = String(cause ?? "").slice(0, MAX_CAUSE_CHARS * 5);
  for (const form of [...roots].sort((left, right) => right.length - left.length)) text = text.split(form).join("<root>");
  text = text.replace(PATH_TOKEN, "<path>").replace(/[^\x20-\x7e]/gu, "?");
  return text.length > MAX_CAUSE_CHARS ? `${text.slice(0, MAX_CAUSE_CHARS - 3)}...` : text;
}

function normalizeFinding(findingId, raw, rootDir) {
  const recognised = raw !== null && typeof raw === "object" && FINDING_STATES.includes(raw.status);
  const status = recognised ? raw.status : "unknown";
  const cause = sanitizeFindingCause(recognised ? raw.cause : "the probe returned no recognised status", rootDir);
  if (status === "ok") return { findingId, status, cause, repair: null };
  const repair = recognised && raw.repair !== null && typeof raw.repair === "object" && !Array.isArray(raw.repair)
    ? raw.repair
    : attendedPrerequisite(`${findingId}-probe-result`, "the probe reported this finding without a repair; re-run the environment readiness report and report the finding if it persists.");
  return { findingId, status, cause, repair };
}

function gitVersionProbe({ rootDir, platform, tempDir, deps }) {
  const resolved = resolvedTool(deps.resolveTrustedExecutableFn ?? resolveTrustedSystemExecutable, "git", platform);
  if (!resolved.ok) {
    return { status: "attended", cause: `git did not resolve to a trusted executable (${resolved.status})`, repair: attendedPrerequisite("git-installed", GUIDANCE[platformName(platform)].git) };
  }
  const run = (deps.runProbeFn ?? runProbe)(resolved.path, ["--version"], { cwd: rootDir, tempDir, acceptSuccessfulEperm: true });
  const version = run?.ok ? String(run.stdout ?? "").match(/git version (\S+)/u)?.[1] ?? null : null;
  if (version === null) {
    return { status: "unknown", cause: "git --version produced no readable version", repair: attendedPrerequisite("git-version-readable", "run git --version in your own terminal and make sure it prints a version, then re-run the readiness report.") };
  }
  const bad = matchKnownBadGit(version);
  if (bad !== null) {
    return { status: "attended", cause: `git ${version} is a known-bad build (${bad.id}; upstream ${bad.upstream}); fixed in ${bad.fixedVersion}`, repair: { ...bad.repair, knownBadId: bad.id, upstream: bad.upstream, fixedVersion: bad.fixedVersion } };
  }
  return { status: "ok", cause: `git ${version} matches no known-bad entry`, repair: null };
}

async function locateKeyDirectory(rootDir, signingDeps) {
  const usable = (value) => typeof value === "string" && value.trim() !== "" && isAbsolute(value);
  // R7-6-F5 (PO decision AC): the ONE shared key-directory resolver, not a second copy of its order.
  // Tiers: environment, machine plane, legacy per-repository value; a consulted store that is invalid
  // is a failure, never "absent". Resolving a directory grants no trust; the anchor set decides.
  const { resolvePoKeyDirectory } = await import("./po-human-approval.mjs");
  const resolution = resolvePoKeyDirectory({ repoRoot: rootDir, dependencies: signingDeps });
  if (resolution?.status === "invalid") {
    const machinePlane = resolution.store === "machine-plane";
    const invalid = machinePlane
      ? { findingId: "po-key-directory", status: "attended", cause: `machine-plane-invalid: the machine-scoped configuration is invalid (${String(resolution.code ?? "no code")})`, repair: attendedPrerequisite("machine-plane-valid", "fix or remove the machine-scoped configuration file in your own terminal, then re-run the readiness report.") }
      : { findingId: "po-key-directory", status: "attended", cause: `repo-scope-invalid: this repository's remembered PO key-directory store is invalid (${String(resolution.code ?? "no code")})`, repair: attendedPrerequisite("po-key-directory-store-valid", "fix or remove this repository's remembered PO key-directory store in your own terminal, then re-run the readiness report.") };
    return { directory: null, legacy: false, invalid };
  }
  if (resolution?.status === "resolved" && usable(resolution.directory)) return { directory: resolution.directory, legacy: resolution.legacy === true, invalid: null };
  // A resolved value that is not an absolute path is a usage error, never "unset" (R7-6-F8).
  if (resolution?.status === "resolved" && typeof resolution.directory === "string" && resolution.directory.trim() !== "") {
    const source = String(resolution.source ?? "environment");
    const invalid = { findingId: "po-key-directory", status: "attended", cause: `key-directory-not-absolute: the PO key directory taken from the ${source} is a relative path; an absolute path is required`, repair: attendedPrerequisite("po-key-directory-absolute", "set the PO key directory to an absolute path in your own terminal, then re-run the readiness report.") };
    return { directory: null, legacy: false, invalid };
  }
  // Unset: no tier supplied a directory.
  return { directory: null, legacy: false, invalid: null };
}

/** One signing-readiness observation per report, shared by the three signing findings. */
function observeSigning(context) {
  context.signing ??= (async () => {
    const signingDeps = context.deps.signingDependencies ?? {};
    const approval = await import("./po-human-approval.mjs");
    const located = await locateKeyDirectory(context.rootDir, signingDeps);
    const probe = approval.probeSigningReadiness({ repository: context.rootDir, directory: located.directory ?? "", legacy: located.legacy, dependencies: signingDeps });
    const byId = new Map();
    for (const finding of probe.findings) {
      const prior = byId.get(finding.findingId);
      if (prior === undefined || (prior.status === "ok" && finding.status !== "ok")) byId.set(finding.findingId, finding);
    }
    if (located.directory === null) {
      byId.set("po-key-directory", located.invalid ?? approval.keyDirectoryUnsetFinding());
      byId.delete("trust-anchor-match");
    }
    // PO decision 2026-11-09: a key directory in a synchronised folder is fine; the requirement is only that it lies outside the repository
    // (enforced by po-human-approval.mjs), so this report no longer warns about the folder.
    return byId;
  })();
  return context.signing;
}
const signingProbe = (findingId) => async (context) => (await observeSigning(context)).get(findingId) ?? {
  status: "unknown",
  cause: `${findingId} was not observed because the PO key directory is not usable yet`,
  repair: attendedPrerequisite("po-key-directory-usable", "resolve the po-key-directory finding of this report first, then re-run the readiness report."),
};

async function readHookChecks(rootDir) {
  const { checkCloneProvisioning } = await import("./check-clone-provisioning.mjs");
  const report = checkCloneProvisioning(rootDir);
  return new Map((Array.isArray(report?.checks) ? report.checks : []).filter((check) => MANDATORY_HOOK_IDS.includes(check?.id)).map((check) => [check.id, check]));
}

async function gitHooksProbe({ rootDir }) {
  const checks = await readHookChecks(rootDir);
  const statusOf = (id) => checks.get(id)?.status ?? "unresolved";
  const named = (...states) => MANDATORY_HOOK_IDS.filter((id) => states.includes(statusOf(id))).map((id) => id.replace(/-hook$/u, "")).join(", ");
  const owned = named("foreign-owner", "decline");
  if (owned !== "") {
    return { status: "attended", cause: `${owned}: a foreign, modified or declined hook is present and is never overwritten`, repair: attendedPrerequisite("git-hooks-ownership", `resolve the ownership of the ${owned} hook in your own terminal (remove the foreign hook or lift the decline), then re-run the readiness report.`) };
  }
  const unresolved = named("unresolved");
  if (unresolved !== "") {
    return { status: "unknown", cause: `${unresolved}: the hook state could not be resolved (no Git repository found)`, repair: attendedPrerequisite("git-repository", "run the readiness report inside a Git repository, then re-run it.") };
  }
  const missing = named("install");
  if (missing !== "") {
    return {
      status: "repairable",
      cause: `missing mandatory hooks: ${missing}`,
      repair: { kind: "command", executable: process.execPath, argv: [fileURLToPath(import.meta.url), "--root", resolve(rootDir), "--repair", "git-hooks"], mutation: true, requiresConfirmation: false, expected: { schema: GIT_HOOKS_REPAIR_SCHEMA, status: "ok" } },
    };
  }
  return { status: "ok", cause: "pre-push, pre-commit and commit-msg hooks are installed", repair: null };
}

const pendingOwnerProbe = (findingId) => () => ({
  status: "unknown",
  cause: `no probe for ${findingId} is registered in this build`,
  repair: attendedPrerequisite(`${findingId}-probe`, "the probe for this finding belongs to its owning R7 contract (R7-2, R7-3 or R7-5) and registers through the findingProbes seam; until it ships this finding stays unknown and the report stays non-gating."),
});

/** One scanner observation per report: reuses runToolchainPreflight's statuses (never a second probe path). A scanner that is
 * not ready is an attended prerequisite finding, never ok and never clean; the install-command text stays out of this report. */
const scannerProbe = (tool) => (context) => {
  context.scanners ??= runToolchainPreflight({
    rootDir: context.rootDir,
    manifestResult: { status: "ok", manifest: { security: { scanners: { gitleaks: { enabled: true }, "osv-scanner": { enabled: true }, semgrep: { enabled: true } } } } },
    platform: context.platform,
    tempDir: context.tempDir,
  }, context.deps);
  const entry = context.scanners.results.find((candidate) => candidate.tool === tool);
  if (entry?.status === "ready") return { status: "ok", cause: `${tool} ${entry.version ?? "(version unreported)"} is ready`, repair: null };
  const status = entry?.status ?? "unobserved";
  // C28e: a state that says the check itself could not look (a sandboxed session on WSL) asks for no install: the tool may well be present.
  if (HOST_BOUNDARY_STATES.has(status)) {
    return { status: "unknown", cause: `${tool} could not be observed at this execution boundary (${status})`, repair: attendedPrerequisite(`${tool}-observable`, `re-run the readiness report in your own terminal, outside any sandbox; do not reinstall ${tool} from this result.`) };
  }
  // C28e (PO tiles 2026-11-12): the repair names the tool's class in the one registry and its section of docs/toolchain.md, and a deferral the
  // person recorded on this machine (lib/toolchain-deferrals.mjs). A deferral never makes the finding ok and never reaches the close; the plan
  // gate (lib/security-close-status.mjs scannerEntryReadiness reads the preflight result, not this report) refuses a missing scanner in every
  // project that has not opted the security gate out, and a deferral answers that refusal only outside a critical calibration.
  const deferral = (context.deps.readToolDeferral ?? readToolDeferral)(tool, context.deps.deferralDependencies ?? {});
  return {
    status: "attended",
    cause: `${tool} prerequisite status: ${status}${deferral === null ? "" : `; installing it was deferred on this machine (${deferral.deferredAt})`}`,
    repair: {
      // C30J-J19: an installed tool at a refused location is not told to be installed; the preflight already holds its fix.
      ...(status === "untrusted_path" && entry?.guidance
        ? attendedPrerequisite(`${tool}-trusted-location`, entry.guidance)
        : attendedPrerequisite(`${tool}-installed`, `${GUIDANCE[platformName(context.platform)][tool]} ${toolchainDocPointer(tool) ?? ""}`.trim())),
      toolClass: toolchainEntry(tool)?.class ?? null,
      installDoc: toolchainDocAnchor(tool),
      deferred: deferral !== null,
    },
  };
};

const DEFAULT_FINDING_PROBES = Object.freeze({
  "git-version": gitVersionProbe,
  "signing-toolchain": signingProbe("signing-toolchain"),
  "po-key-directory": signingProbe("po-key-directory"),
  "trust-anchor-match": signingProbe("trust-anchor-match"),
  "git-hooks": gitHooksProbe,
  "bound-paths-tracked": pendingOwnerProbe("bound-paths-tracked"),
  "orphan-descriptors": pendingOwnerProbe("orphan-descriptors"),
  "approval-verifiable": pendingOwnerProbe("approval-verifiable"),
  "scanner-gitleaks": scannerProbe("gitleaks"),
  "scanner-osv-scanner": scannerProbe("osv-scanner"),
  "scanner-semgrep": scannerProbe("semgrep"),
});

export async function runEnvironmentReadinessReport({ rootDir = process.cwd(), platform = process.platform, tempDir = tmpdir() } = {}, deps = {}) {
  const context = { rootDir: resolve(rootDir), platform, tempDir, deps, signing: null };
  const findings = [];
  for (const findingId of ENVIRONMENT_FINDING_IDS) {
    const probe = deps.findingProbes?.[findingId] ?? DEFAULT_FINDING_PROBES[findingId];
    let raw;
    try { raw = await probe(context); }
    catch (error) {
      raw = { status: "unknown", cause: `the ${findingId} probe could not complete (${error?.code ?? error?.name ?? "error"})`, repair: attendedPrerequisite(`${findingId}-probe`, "re-run the environment readiness report; if the same finding persists, report it together with this cause.") };
    }
    findings.push(normalizeFinding(findingId, raw, rootDir));
  }
  return { schema: ENVIRONMENT_READINESS_SCHEMA, mutation: false, nonGating: true, ok: findings.every((finding) => finding.status === "ok"), findings };
}

/**
 * C75 GW-17: the open required scanner findings, synchronously, for the onboarding driver's first question round. The same probes and finding
 * shape as the readiness report's `scanner-*` findings; only `attended` findings of a required tool (an `unknown` one asks for no install). PO tile
 * 2026-12-02: a deferral recorded on this machine does NOT lift the stop, so a deferred finding stays in the list (`repair.deferred` says so).
 * osv-scanner counts only where the project carries package sources (or its manifest entry says `enabled: true`). A probe that throws adds nothing.
 */
export function openRequiredScannerFindings({ rootDir = process.cwd(), platform = process.platform, tempDir = tmpdir() } = {}, deps = {}) {
  const context = { rootDir: resolve(rootDir), platform, tempDir, deps, signing: null };
  const open = [];
  for (const findingId of ENVIRONMENT_FINDING_IDS.filter((id) => id.startsWith("scanner-"))) {
    let finding;
    try { finding = normalizeFinding(findingId, DEFAULT_FINDING_PROBES[findingId](context), rootDir); } catch { continue; }
    if (finding.status !== "attended" || finding.repair?.toolClass !== "required") continue;
    const tool = findingId.slice("scanner-".length);
    if (tool === "osv-scanner" && !osvScannerRequired(context.rootDir, deps)) continue;
    open.push({ tool, ...finding });
  }
  return open;
}

/** Whether osv-scanner is close-required for this project: package sources are present or undecided, or the manifest entry says `enabled: true`. */
function osvScannerRequired(rootDir, deps) {
  if (packageSourcesInputFromFiles(rootDir, deps)["repo.hasPackageSources"] !== false) return true;
  try { return (deps.manifestResult ?? loadManifest(rootDir))?.manifest?.security?.scanners?.["osv-scanner"]?.enabled === true; } catch { return false; }
}

/** The typed repair of the git-hooks finding: installs exactly the mandatory hooks that are absent. A
 * foreign, modified or declined hook is never touched, and no confirmation is asked. */
export async function repairMandatoryGitHooks({ rootDir } = {}) {
  const root = resolve(rootDir ?? process.cwd());
  const before = await readHookChecks(root);
  const hooks = [];
  for (const id of MANDATORY_HOOK_IDS) {
    const status = before.get(id)?.status ?? "unresolved";
    if (status !== "install") { hooks.push({ id, before: status, action: "left-unchanged" }); continue; }
    try {
      const { applyInstall } = await import(HOOK_INSTALLERS[id]);
      hooks.push({ id, before: status, action: "install", result: String(applyInstall({ rootDir: root })?.status ?? "unknown") });
    } catch (error) {
      hooks.push({ id, before: status, action: "install", result: `failed (${error?.code ?? error?.name ?? "error"})` });
    }
  }
  const after = await readHookChecks(root);
  const ok = MANDATORY_HOOK_IDS.every((id) => ["current", "refresh"].includes(after.get(id)?.status));
  return { schema: GIT_HOOKS_REPAIR_SCHEMA, status: ok ? "ok" : "not-ok", hooks: hooks.map((hook) => ({ ...hook, after: after.get(hook.id)?.status ?? "unresolved" })) };
}

function parseArgs(argv) {
  let rootDir = process.cwd();
  let environmentReadiness = false;
  let repair = null;
  const usage = "Usage: toolchain-preflight.mjs [--root <repository>] [--environment-readiness | --repair git-hooks]";
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--environment-readiness") { environmentReadiness = true; continue; }
    if (argv[index] === "--repair" && argv[index + 1] === "git-hooks") { repair = argv[++index]; continue; }
    if (argv[index] !== "--root" || !argv[index + 1]) throw new Error(usage);
    rootDir = argv[++index];
  }
  if (environmentReadiness && repair !== null) throw new Error(usage);
  return { rootDir, environmentReadiness, repair };
}
async function cliMain(argv) {
  const { rootDir, environmentReadiness, repair } = parseArgs(argv);
  const emit = (output) => process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (repair !== null) { const output = await repairMandatoryGitHooks({ rootDir }); emit(output); return output.status === "ok" ? 0 : 2; }
  if (environmentReadiness) { emit(await runEnvironmentReadinessReport({ rootDir })); return 0; }
  const output = runToolchainPreflight({ rootDir }); emit(output); return output.exitCode;
}
if (isDirectInvocation(import.meta.url)) {
  cliMain(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { process.stderr.write(`toolchain-preflight: ${error.message}\n`); process.exitCode = 2; });
}
