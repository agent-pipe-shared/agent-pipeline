// SPDX-License-Identifier: SUL-1.0

/** Host-side post-install receipt writer and read-only receipt adapter (implementation of scripts/installed-plugin-attestation-host.mjs, which keeps the command line). */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyInstalledPluginAttestation } from "./installed-plugin-attestation.mjs";
import { observeRunnerPublicCoreIdentity } from "./public-core-observation.mjs";
import { boundedCopySafeCommand } from "./copy-safe-command.mjs";
import { observeAntigravityLoadedTopologyWithWiring as observeAntigravityLoadedTopology } from "./antigravity-topology-refresh-host.mjs";

// The command line stays in scripts/installed-plugin-attestation-host.mjs; the setup command names that script.
const SCRIPT_PATH = fileURLToPath(new URL("../scripts/installed-plugin-attestation-host.mjs", import.meta.url));
export const HOST_RESULT_SCHEMA = "pipeline.installed-plugin-attestation-host-result.v1";
export const INSTALLED_PLUGIN_ATTESTATION_SETUP_BOUNDARY = Object.freeze({
  executionBoundary: "host",
  invocation: "agent-tool-call",
  codexToolCallPermitted: true,
});
const RECEIPT_SCHEMA = "pipeline.installed-plugin-attestation.v1";
const REQUEST_SCHEMA = "pipeline.installed-plugin-attestation-authority-request.v1";
const SHA256 = /^[0-9a-f]{64}$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/u;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0)[^\r\n]+$/u;
export const INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER = Object.freeze({
  codex: Object.freeze([".codex-plugin/plugin.json", "agents/critic.md", "hooks/codex-hooks.json", "hooks/codex-pretool-guard.mjs", "skills/critic-review/SKILL.md"]),
  claude: Object.freeze([".claude-plugin/plugin.json", "agents/critic.md", "hooks.json", "hooks/guard-lifecycle-ready.mjs", "skills/critic-review/SKILL.md"]),
  antigravity: Object.freeze(["hooks.json", "hooks/antigravity-pretool-guard.mjs", "hooks/antigravity-start-hint.mjs", "plugin.json", "skills/critic-review/SKILL.md"]),
});
export const DEFAULT_INSTALLED_PLUGIN_PROTECTED_PATHS = INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER.codex;
const identityKeys = ["dev", "ino", "mode", "uid", "gid", "nlink", "size", "mtimeNs", "ctimeNs"];

const hash = (value) => createHash("sha256").update(value).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Threat model (PO decision 2026-10-17): the pipeline protects against the agent, not against other local OS accounts;
// the host is protected by the OS login. Native Windows reports synthetic POSIX mode bits (0o666 / 0o777) that carry
// no information, so only there the mode-bit checks are skipped. Every other check (type, symlink, link count,
// atomic readback) is unchanged, and every other platform keeps the owner-only mode gate. `platform` is a test seam
// that lets any host drive the win32 branch; production callers never pass it.
const modeBitsApply = (platform) => platform !== "win32";

function physicalDirectory(path, mode = null, platform = process.platform) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path || path.includes("\0")) throw new Error("IPA-HOST-DIRECTORY");
  mkdirSync(path, { recursive: true, mode: mode ?? 0o700 });
  const info = lstatSync(path, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path || (modeBitsApply(platform) && (info.mode & 0o022n) !== 0n)) throw new Error("IPA-HOST-DIRECTORY");
  return { path, info };
}

function captureIdentity(info, physicalPath, bytes) {
  return {
    physicalPath,
    physicalPathSha256: hash(physicalPath),
    dev: Number(info.dev), ino: Number(info.ino), mode: Number(info.mode), uid: Number(info.uid),
    gid: Number(info.gid), nlink: Number(info.nlink), size: Number(info.size),
    mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs), contentSha256: hash(bytes),
  };
}

function requestValid(request) {
  return exact(request, ["schema", "provider", "plugin", "sourceClass", "physicalRootPathSha256", "physicalRootIdentitySha256", "installedContentSha256", "protectedGraphSha256"])
    && request.schema === REQUEST_SCHEMA && ID.test(request.provider ?? "")
    && exact(request.plugin, ["name", "version"]) && ID.test(request.plugin.name ?? "") && VERSION.test(request.plugin.version ?? "")
    && (request.sourceClass === "local-development" || request.sourceClass === "unattested-local-copy")
    && [request.physicalRootPathSha256, request.physicalRootIdentitySha256, request.installedContentSha256, request.protectedGraphSha256].every((value) => SHA256.test(value ?? ""));
}

function receiptName(request) {
  if (!requestValid(request)) throw new Error("IPA-HOST-REQUEST");
  return `${hash(canonical(request))}.json`;
}

function locatorBinding({ provider, plugin, installedPluginRoot }) {
  if (!ID.test(provider ?? "") || !exact(plugin, ["name", "version"]) || !ID.test(plugin.name ?? "") || !VERSION.test(plugin.version ?? "")
    || typeof installedPluginRoot !== "string" || !isAbsolute(installedPluginRoot) || resolve(installedPluginRoot) !== installedPluginRoot) throw new Error("IPA-HOST-LOCATOR-INPUT");
  return { provider, plugin, installedRootPathSha256: hash(installedPluginRoot) };
}

function locatorName(binding) {
  return `${hash(canonical({ schema: "pipeline.installed-plugin-source-locator-key.v1", ...binding }))}.source.json`;
}

function locatorValid(value, binding) {
  if (value?.schema === "pipeline.installed-plugin-unattested-locator.v1") {
    return exact(value, ["schema", "provider", "plugin", "installedRootPathSha256", "sourceClass"])
      && value.sourceClass === "unattested-local-copy"
      && canonical({ provider: value.provider, plugin: value.plugin, installedRootPathSha256: value.installedRootPathSha256 }) === canonical(binding);
  }
  return exact(value, ["schema", "provider", "plugin", "installedRootPathSha256", "sourcePluginRoot", "sourcePluginRootSha256"])
    && value.schema === "pipeline.installed-plugin-source-locator.v1"
    && canonical({ provider: value.provider, plugin: value.plugin, installedRootPathSha256: value.installedRootPathSha256 }) === canonical(binding)
    && typeof value.sourcePluginRoot === "string" && isAbsolute(value.sourcePluginRoot) && resolve(value.sourcePluginRoot) === value.sourcePluginRoot
    && value.sourcePluginRootSha256 === hash(value.sourcePluginRoot);
}

function defaultReceiptDirectory(provider = "codex") {
  const base = provider === "codex" && process.env.CODEX_HOME && isAbsolute(process.env.CODEX_HOME)
    ? resolve(process.env.CODEX_HOME)
    : resolve(homedir(), provider === "claude" ? ".claude" : provider === "antigravity" ? ".gemini" : ".codex");
  return join(base, "agent-pipeline", "installed-plugin-attestations");
}

function readExistingAuthorityDirectory(directory, platform = process.platform) {
  const path = resolve(directory);
  const info = lstatSync(path, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path || (modeBitsApply(platform) && (info.mode & 0o022n) !== 0n)) throw new Error("IPA-HOST-DIRECTORY");
  return path;
}

function assertExternalDirectory(directory, sourcePluginRoot, installedPluginRoot, platform = process.platform) {
  const resolved = resolve(directory);
  for (const root of [sourcePluginRoot, installedPluginRoot]) {
    const physical = realpathSync(root);
    if (inside(physical, resolved) || inside(resolved, physical)) throw new Error("IPA-HOST-RECEIPT-LOCAL");
  }
  return physicalDirectory(resolved, 0o700, platform);
}

function readAuthorityFileOnce(path, platform = process.platform) {
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || (modeBitsApply(platform) && (before.mode & 0o077n) !== 0n)) throw new Error("IPA-HOST-RECEIPT-UNSAFE");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    const bytes = readFileSync(fd);
    const after = fstatSync(fd, { bigint: true });
    const current = lstatSync(path, { bigint: true });
    for (const key of ["dev", "ino", "mode", "uid", "gid", "nlink", "size", "mtimeNs", "ctimeNs"]) {
      if (opened[key] !== after[key] || after[key] !== current[key]) throw new Error("IPA-HOST-RECEIPT-CHANGED");
    }
    if (after.size !== BigInt(bytes.length)) throw new Error("IPA-HOST-RECEIPT-CHANGED");
    return { receiptBytes: bytes, receiptIdentity: captureIdentity(after, path, bytes), releaseAttestation: null };
  } finally { closeSync(fd); }
}

export function readAuthorityFile(path, platform = process.platform, { readOnce = readAuthorityFileOnce } = {}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return readOnce(path, platform);
    } catch (error) {
      if (error?.message !== "IPA-HOST-RECEIPT-CHANGED" || attempt === 2) throw error;
    }
  }
}

export function writeAtomic(directory, name, bytes, platform = process.platform) {
  const target = join(directory, name);
  const temp = join(directory, `.${name}.${process.pid}.${Date.now()}.tmp`);
  let fd;
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
    writeFileSync(fd, bytes);
    if (modeBitsApply(platform)) fchmodSync(fd, 0o600);
    const info = fstatSync(fd, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n || info.size !== BigInt(bytes.length) || (modeBitsApply(platform) && (info.mode & 0o077n) !== 0n)) throw new Error("IPA-HOST-WRITE");
    closeSync(fd); fd = undefined;
    renameSync(temp, target);
    return target;
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
}

/** Read-only callback for verifyInstalledPluginAttestation; the request alone selects the receipt. */
export function readExternalInstalledPluginReceipt(request, { receiptDirectory = defaultReceiptDirectory(request?.provider), platform = process.platform } = {}) {
  try {
    const path = readExistingAuthorityDirectory(receiptDirectory, platform);
    return readAuthorityFile(join(path, receiptName(request)), platform);
  } catch {
    return null;
  }
}

/** Bootstrap/readback consumer. The private source path is loaded only from a 0600 host locator. */
export function verifyLocalDevelopmentInstalledPluginReceipt(input, {
  antigravityConfigRoot = join(homedir(), ".gemini"),
  antigravityWorkspaceRoot = process.cwd(),
  receiptDirectory = defaultReceiptDirectory(input?.provider),
  verify = verifyInstalledPluginAttestation,
  observe = (value, deps) => observeRunnerPublicCoreIdentity(input?.provider, value, deps),
  platform = process.platform,
} = {}) {
  try {
    const protectedPaths = input?.protectedPaths ?? INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[input?.provider];
    const normalized = { ...input, protectedPaths };
    const expectedKeys = ["antigravity", "claude"].includes(normalized.provider)
      ? ["provider", "plugin", "installedPluginRoot", "registryInstalledPluginRoot", "protectedPaths"]
      : ["provider", "plugin", "installedPluginRoot", "registrySourcePluginRoot", "protectedPaths"];
    if (!exact(normalized, expectedKeys) || !Object.hasOwn(INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER, normalized.provider)) throw new Error("IPA-HOST-INPUT");
    const binding = locatorBinding(normalized);
    const authorityDirectory = readExistingAuthorityDirectory(receiptDirectory, platform);
    const locatorAuthority = readAuthorityFile(join(authorityDirectory, locatorName(binding)), platform);
    const installedOwner = lstatSync(normalized.installedPluginRoot, { bigint: true });
    if (BigInt(locatorAuthority.receiptIdentity.uid) !== installedOwner.uid
      || BigInt(locatorAuthority.receiptIdentity.gid) !== installedOwner.gid) throw new Error("IPA-HOST-LOCATOR-OWNER");
    const locator = JSON.parse(Buffer.from(locatorAuthority.receiptBytes).toString("utf8"));
    if (!locatorValid(locator, binding)) throw new Error("IPA-HOST-LOCATOR");
    const isUnattested = locator.schema === "pipeline.installed-plugin-unattested-locator.v1";
    if (normalized.provider === "antigravity") {
      const topology = observeAntigravityLoadedTopology({ loadedPluginRoot: normalized.installedPluginRoot, configRoot: antigravityConfigRoot, workspaceRoot: antigravityWorkspaceRoot });
      if (topology.status !== "current") throw new Error("IPA-HOST-LOCATOR-SOURCE");
      if (!isUnattested && topology.sourcePluginRoot !== locator.sourcePluginRoot) {
        // A registered marketplace mirror and managed copy may both derive from
        // the same approved Git source. Revalidate the physical registered copy,
        // then verify the loaded copy against that source below. No gitless root
        // gains origin authority from its registry name or manifest alone.
        const registryCopy = observe({ sourcePluginRoot: locator.sourcePluginRoot, installedPluginRoot: topology.sourcePluginRoot });
        if (registryCopy?.status !== "ready" || registryCopy.plugin.name !== normalized.plugin.name
          || registryCopy.plugin.version !== normalized.plugin.version) throw new Error("IPA-HOST-LOCATOR-SOURCE");
      }
    }
    if (["antigravity", "claude"].includes(normalized.provider)) {
      if (realpathSync(normalized.registryInstalledPluginRoot) !== realpathSync(normalized.installedPluginRoot)) throw new Error("IPA-HOST-LOCATOR-INSTALLED");
    } else if (!isUnattested && realpathSync(normalized.registrySourcePluginRoot) !== locator.sourcePluginRoot) {
      const registryCopy = observe({
        sourcePluginRoot: locator.sourcePluginRoot,
        installedPluginRoot: normalized.registrySourcePluginRoot,
      });
      if (registryCopy?.status !== "ready"
        || registryCopy.plugin.name !== normalized.plugin.name
        || registryCopy.plugin.version !== normalized.plugin.version) {
        throw new Error("IPA-HOST-LOCATOR-SOURCE");
      }
    }
    return verify({
      provider: normalized.provider, plugin: normalized.plugin,
      installedPluginRoot: normalized.installedPluginRoot,
      source: isUnattested
        ? { class: "unattested-local-copy" }
        : { class: "local-development", sourcePluginRoot: locator.sourcePluginRoot },
      protectedPaths,
    }, {
      observeLocal: observe,
      readExternalReceipt: (request) => readExternalInstalledPluginReceipt(request, { receiptDirectory, platform }),
      platform,
    });
  } catch {
    return { schema: "pipeline.installed-plugin-attestation-verification.v1", status: "unavailable", reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"] };
  }
}

/** Resolve exactly one enabled Codex local-development source from host registry readback. */
export function resolveCodexRegistrySource({ plugin, readPluginList = () => {
  const result = spawnSync("codex", ["plugin", "list", "--json"], { encoding: "utf8", shell: false, timeout: 5_000, maxBuffer: 1024 * 1024 });
  return result.status === 0 ? result.stdout : null;
} } = {}) {
  try {
    const payload = JSON.parse(readPluginList());
    const matches = payload.installed.filter((entry) => entry?.pluginId === "pipeline-core@agent-pipeline-local"
      && entry.name === plugin.name && entry.version === plugin.version && entry.installed === true && entry.enabled === true
      && entry.marketplaceName === "agent-pipeline-local"
      && entry.marketplaceSource?.sourceType === "local" && typeof entry.marketplaceSource.source === "string"
      && entry.source?.source === "local" && typeof entry.source.path === "string"
      && isAbsolute(entry.marketplaceSource.source) && resolve(entry.marketplaceSource.source) === entry.marketplaceSource.source
      && isAbsolute(entry.source.path) && resolve(entry.source.path) === entry.source.path
      && resolve(entry.marketplaceSource.source, "plugins", "pipeline-core") === resolve(entry.source.path));
    if (matches.length !== 1) return null;
    const root = realpathSync(matches[0].source.path);
    const info = lstatSync(root, { bigint: true });
    return info.isDirectory() && !info.isSymbolicLink() ? root : null;
  } catch { return null; }
}

/** Resolve one exact Claude local marketplace registration and its loaded cache root. */
export function resolveClaudeRegistryBinding({
  plugin,
  installedPluginRoot,
  readPluginList = () => {
    const result = spawnSync("claude", ["plugin", "list", "--json"], { encoding: "utf8", shell: false, timeout: 5_000, maxBuffer: 1024 * 1024 });
    return result.status === 0 ? result.stdout : null;
  },
  readKnownMarketplaces = () => readFileSync(resolve(homedir(), ".claude", "plugins", "known_marketplaces.json"), "utf8"),
} = {}) {
  try {
    const entries = JSON.parse(readPluginList());
    const registry = JSON.parse(readKnownMarketplaces());
    const matches = entries.filter((entry) => entry?.id === "pipeline-core@agent-pipeline-local"
      && entry.version === plugin.version && entry.enabled === true);
    if (matches.length !== 1) return null;
    const source = registry?.["agent-pipeline-local"]?.source;
    if (source?.source !== "directory" || typeof source.path !== "string" || !isAbsolute(source.path)
      || resolve(source.path) !== source.path) return null;
    const marketplacePluginRoot = realpathSync(resolve(source.path, "plugins", "pipeline-core"));
    // Claude's list payload has shipped both with and without `installPath`.
    // When it is absent, the executing script's physical root is the only
    // observed loaded root; it is not reconstructed from the marketplace.
    // A present installPath remains an exact, non-negotiable cross-check.
    const loadedPluginRoot = realpathSync(installedPluginRoot);
    const installPath = matches[0].installPath;
    if (installPath !== undefined && (typeof installPath !== "string" || !isAbsolute(installPath)
      || resolve(installPath) !== installPath)) return null;
    const marketplaceInfo = lstatSync(marketplacePluginRoot, { bigint: true });
    const loadedInfo = lstatSync(loadedPluginRoot, { bigint: true });
    if (!marketplaceInfo.isDirectory() || marketplaceInfo.isSymbolicLink()
      || !loadedInfo.isDirectory() || loadedInfo.isSymbolicLink()) return null;
    // Claude may report a retained cache mirror in installPath while it is
    // executing the plugin directly from the registered directory source.
    // The actual script URL is the observed loaded root.  When that root is
    // exactly the registered non-symlink marketplace root, it is the direct
    // topology and the cache metadata must not make the reachable direct path
    // disappear.  For every non-direct topology, installPath remains an exact
    // physical-root cross-check before a receipt can be considered.
    if (marketplacePluginRoot === loadedPluginRoot) {
      if (typeof installPath === "string") {
        const cacheInfo = lstatSync(realpathSync(installPath), { bigint: true });
        if (!cacheInfo.isDirectory() || cacheInfo.isSymbolicLink()) return null;
      }
      return { installedPluginRoot: loadedPluginRoot, marketplacePluginRoot };
    }
    const installedRoot = typeof installPath === "string" ? realpathSync(installPath) : loadedPluginRoot;
    if (installedRoot !== loadedPluginRoot) return null;
    const installedInfo = lstatSync(installedRoot, { bigint: true });
    if (!installedInfo.isDirectory() || installedInfo.isSymbolicLink()) return null;
    return { installedPluginRoot: installedRoot, marketplacePluginRoot };
  } catch { return null; }
}

/** Resolve the exact Antigravity path registration selecting this loaded plugin. */
export function resolveAntigravityRegistryInstalledRoot({ installedPluginRoot, configRoot = join(homedir(), ".gemini"), workspaceRoot = process.cwd() } = {}) {
  const observation = observeAntigravityLoadedTopology({ loadedPluginRoot: installedPluginRoot, configRoot, workspaceRoot });
  return observation.status === "current" ? observation.loadedPluginRoot : null;
}

export function writeCodexRegistryInstalledPluginReceipt(input, dependencies = {}) {
  const registrySourcePluginRoot = resolveCodexRegistrySource({
    plugin: input?.plugin,
    ...(typeof dependencies.readPluginList === "function" ? { readPluginList: dependencies.readPluginList } : {}),
  });
  if (registrySourcePluginRoot === null) {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-REGISTRY-SOURCE" };
  }

  let sourcePluginRoot = registrySourcePluginRoot;
  if (typeof input?.sourcePluginRoot === "string") {
    try {
      sourcePluginRoot = realpathSync(input.sourcePluginRoot);
      if (sourcePluginRoot !== registrySourcePluginRoot) {
        const observe = dependencies.observe
          ?? ((value, deps) => observeRunnerPublicCoreIdentity("codex", value, deps));
        const registryCopy = observe({
          sourcePluginRoot,
          installedPluginRoot: registrySourcePluginRoot,
        });
        if (registryCopy?.status !== "ready"
          || registryCopy.plugin.name !== input.plugin.name
          || registryCopy.plugin.version !== input.plugin.version) {
          return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-READBACK" };
        }
      }
    } catch {
      return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-READBACK" };
    }
  }

  return writeLocalDevelopmentInstalledPluginReceipt({ ...input, sourcePluginRoot }, dependencies);
}

// ADR-0125 and its 2026-11-27 amendment: the Codex install step writes ONE Pipeline-owned rules file into the Codex user layer. It admits a closed list of
// read-only Pipeline script verbs (every pattern ends at the verb, so a writing verb of the same script is never admitted). Row: script, verb or null,
// justification, and the writing call (script, verb) that every rule names as its not_match example. Each verb's source handler prints and reads only (no State, signature, commit or push).
const CODEX_RULES_FILE_NAME = "agent-pipeline.rules";
const CODEX_RULES_HEADER = [
  "# agent-pipeline.rules: generated by the Agent-Pipeline install step, owned by the Pipeline.",
  "# The Codex install step (installed-plugin-attestation-host.mjs write-local-from-codex-registry)",
  "# rewrites this file at every Codex install, so a hand edit is lost; remove the file to withdraw it.",
  "# It admits a closed list of read-only Pipeline script verbs without escalation. Every pattern",
  "# ends at the verb, so a verb that writes state, signs, commits or pushes is never admitted.",
  "# Format source 1 (official, experimental): https://developers.openai.com/codex/rules",
  "# Format source 2 (version-pinned): https://github.com/openai/codex/blob/rust-v0.107.0/codex-rs/execpolicy/README.md",
].join("\n");
const CODEX_READ_ONLY_VERBS = Object.freeze([
  ["pipeline-start-preflight.mjs", null, "pipeline-start-preflight.mjs reports start readiness and writes only its own bootstrap readback and housekeeping records, never State, a signature, a commit or a push", "pipeline-state.mjs", "approve-push"],
  ["pipeline-state.mjs", "inspect", "pipeline-state.mjs inspect reads and prints the project state and writes nothing", "pipeline-state.mjs", "approve-push"],
  ["pipeline-state.mjs", "feature-package-inspect", "pipeline-state.mjs feature-package-inspect lists and validates feature packages and writes nothing", "pipeline-state.mjs", "feature-package-apply"],
  ["pipeline-state.mjs", "feature-package-status", "pipeline-state.mjs feature-package-status validates one feature package manifest and writes nothing", "pipeline-state.mjs", "feature-package-apply"],
  ["resume-hint.mjs", "inspect", "resume-hint.mjs inspect reads the resume hint and the answered intake values and writes nothing", "resume-hint.mjs", "capture"],
  ["wait-host-commit.mjs", null, "wait-host-commit.mjs waits for a background Goldfish host commit by reading private records and changes nothing", "goldfish-host-commit-recover.mjs", "apply"],
  ["dispatch-briefing.mjs", "probe", "dispatch-briefing.mjs probe checks dispatch readiness and writes nothing", "dispatch-briefing.mjs", "build"],
  ["session-authority-repair.mjs", "inspect", "session-authority-repair.mjs inspect reads the session authority registry and writes nothing", "session-authority-repair.mjs", "heal"],
  ["session-authority-repair.mjs", "inspect-aside", "session-authority-repair.mjs inspect-aside lists one retained registry directory and writes nothing", "session-authority-repair.mjs", "move-aside"],
]);
const rulesText = (value) => typeof value === "string" && value !== "" && !/[\0\r\n]/u.test(value);

/**
 * Pure: the exact text of the rules file for one installed plugin root. `interpreters` are the spellings of the Node token a Codex session was seen to use
 * (the default is `node`, the spelling of the skill, the hook descriptor and the host-postinstall action); each verb gets one rule per spelling. Every token is
 * JSON-quoted, which is also a valid Starlark string, so a root with a space, a quote or a backslash stays one token.
 */
export function codexReadOnlyRulesText({ installedPluginRoot, interpreters = ["node"] } = {}) {
  if (!rulesText(installedPluginRoot) || !isAbsolute(installedPluginRoot)) throw new TypeError("codexReadOnlyRulesText requires an absolute installedPluginRoot");
  if (!Array.isArray(interpreters) || interpreters.length === 0 || !interpreters.every(rulesText)) throw new TypeError("codexReadOnlyRulesText requires a non-empty list of interpreter spellings");
  const tokens = (...parts) => `[${parts.map((part) => JSON.stringify(part)).join(", ")}]`;
  const script = (name) => join(installedPluginRoot, "scripts", name);
  const rules = interpreters.flatMap((interpreter) => CODEX_READ_ONLY_VERBS.map(([name, verb, why, notName, notVerb]) => {
    const pattern = tokens(interpreter, script(name), ...(verb === null ? [] : [verb]));
    return `prefix_rule(\n    pattern = ${pattern},\n    decision = "allow",\n    justification = ${JSON.stringify(why)},\n    match = [${pattern}],\n    not_match = [${tokens(interpreter, script(notName), notVerb)}],\n)`;
  }));
  return `${CODEX_RULES_HEADER}\n\n${rules.join("\n\n")}\n`;
}

/**
 * Writes the one Pipeline-owned file `agent-pipeline.rules` into an explicit absolute rules directory (it never derives a home): atomic (temp file beside it,
 * then rename), rewritten on every call, no other file in the directory is read, changed or deleted. Never throws; the reason is a fixed path-free code.
 */
export function writeCodexUserRulesFile({ installedPluginRoot, rulesDirectory } = {}) {
  let bytes;
  try {
    if (typeof rulesDirectory !== "string" || !isAbsolute(rulesDirectory) || !rulesText(rulesDirectory)) throw new TypeError("rules directory");
    bytes = Buffer.from(codexReadOnlyRulesText({ installedPluginRoot }), "utf8");
  } catch { return { status: "failed", reason: "IPA-HOST-RULES-INPUT" }; }
  try {
    mkdirSync(rulesDirectory, { recursive: true });
    writeAtomic(rulesDirectory, CODEX_RULES_FILE_NAME, bytes);
    return { status: "written", reason: "IPA-HOST-RULES-WRITTEN" };
  } catch { return { status: "failed", reason: "IPA-HOST-RULES-WRITE" }; }
}

/**
 * Copy-safe rendering of the existing host writer. The operation selection is
 * exactly the CLI's current provider contract; no second attestation path is
 * introduced here.
 */
export function installedPluginAttestationSetupCommand({
  provider, version, sourcePluginRoot = null, installedPluginRoot,
  launcher = SCRIPT_PATH,
} = {}) {
  if (!Object.hasOwn(INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER, provider)
    || !VERSION.test(version ?? "") || typeof installedPluginRoot !== "string" || !isAbsolute(installedPluginRoot)
    || typeof launcher !== "string" || !isAbsolute(launcher)) throw new TypeError("installedPluginAttestationSetupCommand requires a supported provider, version, and absolute launcher/installed root");
  const operation = provider === "codex" ? "write-local-from-codex-registry"
    : provider === "claude" ? "write-local-from-registry" : "write-local";
  if ((sourcePluginRoot !== null
      && (typeof sourcePluginRoot !== "string" || !isAbsolute(sourcePluginRoot)))
    || (provider !== "codex" && sourcePluginRoot === null)) {
    throw new TypeError("installedPluginAttestationSetupCommand source root does not match provider contract");
  }
  const argv = [launcher, operation];
  if (provider !== "codex") argv.push("--provider", provider);
  argv.push("--version", version);
  if (sourcePluginRoot !== null) argv.push("--source-plugin-root", sourcePluginRoot);
  argv.push("--installed-plugin-root", installedPluginRoot);
  return boundedCopySafeCommand({ executable: "node", argv });
}

/** Independent receipt verification used after the host writer exits. */
export function readInstalledPluginAttestationSetup({ provider, version, sourcePluginRoot = null, installedPluginRoot } = {}, dependencies = {}) {
  try {
    const plugin = { name: "pipeline-core", version };
    let locator = {};
    if (provider === "codex") {
      const registrySourcePluginRoot = resolveCodexRegistrySource({
        plugin,
        ...(typeof dependencies.readPluginList === "function" ? { readPluginList: dependencies.readPluginList } : {}),
      });
      if (registrySourcePluginRoot === null) throw new Error("registry source unavailable");
      locator = { registrySourcePluginRoot };
    } else if (provider === "claude") {
      const binding = resolveClaudeRegistryBinding({
        plugin, installedPluginRoot,
        ...(typeof dependencies.readPluginList === "function" ? { readPluginList: dependencies.readPluginList } : {}),
        ...(typeof dependencies.readKnownMarketplaces === "function" ? { readKnownMarketplaces: dependencies.readKnownMarketplaces } : {}),
      });
      if (binding === null || binding.marketplacePluginRoot !== realpathSync(sourcePluginRoot)) throw new Error("registry binding unavailable");
      locator = { registryInstalledPluginRoot: binding.installedPluginRoot };
    } else if (provider === "antigravity") {
      if (typeof sourcePluginRoot !== "string") throw new Error("source unavailable");
      locator = { registryInstalledPluginRoot: realpathSync(installedPluginRoot) };
    } else throw new Error("provider unsupported");
    const result = verifyLocalDevelopmentInstalledPluginReceipt({
      provider, plugin, installedPluginRoot, ...locator,
      protectedPaths: INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[provider],
    }, dependencies);
    return result.status === "verified"
      ? { status: "verified", schema: HOST_RESULT_SCHEMA, code: "IPA-HOST-RECEIPT-VERIFIED", digest: result.receiptId }
      : { status: "failed", schema: HOST_RESULT_SCHEMA, code: result.reasonCodes?.[0] ?? "IPA-HOST-READBACK" };
  } catch {
    return { status: "failed", schema: HOST_RESULT_SCHEMA, code: "IPA-HOST-READBACK" };
  }
}

export function writeClaudeRegistryInstalledPluginReceipt(input, dependencies = {}) {
  if (typeof input?.sourcePluginRoot !== "string") {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-SOURCE-REQUIRED" };
  }
  const binding = resolveClaudeRegistryBinding({
    plugin: input?.plugin,
    installedPluginRoot: input?.installedPluginRoot,
    ...(typeof dependencies.readPluginList === "function" ? { readPluginList: dependencies.readPluginList } : {}),
    ...(typeof dependencies.readKnownMarketplaces === "function" ? { readKnownMarketplaces: dependencies.readKnownMarketplaces } : {}),
  });
  if (binding === null) return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-REGISTRY-BINDING" };
  return writeLocalDevelopmentInstalledPluginReceipt({ ...input, provider: "claude" }, dependencies);
}

/**
 * Post-install host operation. It never installs or copies the plugin. It first
 * verifies a clean source↔installed readback, writes a path-free receipt outside
 * both trees, then asks the provider-neutral core to read and verify that file.
 */
export function writeLocalDevelopmentInstalledPluginReceipt(input, {
  receiptDirectory = defaultReceiptDirectory(input?.provider),
  observe = (value, deps) => observeRunnerPublicCoreIdentity(input?.provider, value, deps),
  platform = process.platform,
} = {}) {
  const protectedPaths = input?.protectedPaths ?? INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[input?.provider];
  const normalized = { ...input, protectedPaths };
  if (!exact(normalized, ["provider", "plugin", "sourcePluginRoot", "installedPluginRoot", "protectedPaths"])
    || !Object.hasOwn(INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER, normalized.provider) || !ID.test(normalized.plugin?.name ?? "") || !VERSION.test(normalized.plugin?.version ?? "")
    || !isAbsolute(normalized.sourcePluginRoot ?? "") || !isAbsolute(normalized.installedPluginRoot ?? "")
    || !Array.isArray(protectedPaths) || protectedPaths.length === 0 || !protectedPaths.every((path) => SAFE_PATH.test(path))
    || new Set(protectedPaths).size !== protectedPaths.length || [...protectedPaths].sort().join("\0") !== protectedPaths.join("\0")) {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-INPUT" };
  }
  try {
    const directory = assertExternalDirectory(receiptDirectory, normalized.sourcePluginRoot, normalized.installedPluginRoot, platform);
    const observation = observe({ sourcePluginRoot: normalized.sourcePluginRoot, installedPluginRoot: normalized.installedPluginRoot });
    if (observation?.status !== "ready" || observation.plugin.name !== normalized.plugin.name || observation.plugin.version !== normalized.plugin.version) {
      return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-READBACK" };
    }
    const binding = locatorBinding(normalized);
    const locator = {
      schema: "pipeline.installed-plugin-source-locator.v1", ...binding,
      sourcePluginRoot: normalized.sourcePluginRoot,
      sourcePluginRootSha256: hash(normalized.sourcePluginRoot),
    };
    const locatorPath = writeAtomic(directory.path, locatorName(binding), Buffer.from(`${JSON.stringify(locator)}\n`), platform);
    let writtenPath = null;
    const verification = verifyInstalledPluginAttestation({
      provider: normalized.provider,
      plugin: normalized.plugin,
      installedPluginRoot: normalized.installedPluginRoot,
      source: { class: "local-development", sourcePluginRoot: normalized.sourcePluginRoot },
      protectedPaths,
    }, {
      observeLocal: observe,
      platform,
      readExternalReceipt(request) {
        const protectedFiles = protectedPaths.map((path) => {
          const snapshot = readFileSync(join(normalized.installedPluginRoot, path));
          return { path, sha256: hash(snapshot) };
        });
        const unsigned = {
          schema: RECEIPT_SCHEMA, provider: request.provider, plugin: request.plugin,
          installed: {
            physicalRootPathSha256: request.physicalRootPathSha256,
            physicalRootIdentitySha256: request.physicalRootIdentitySha256,
            contentSha256: request.installedContentSha256,
          },
          source: { class: "local-development", ...observation.candidate },
          protected: { graphSha256: request.protectedGraphSha256, files: protectedFiles },
        };
        const receipt = { ...unsigned, receiptId: hash(canonical(unsigned)) };
        writtenPath = writeAtomic(directory.path, receiptName(request), Buffer.from(`${JSON.stringify(receipt)}\n`), platform);
        return readAuthorityFile(writtenPath, platform);
      },
    });
    if (verification.status !== "verified") {
      if (writtenPath !== null) rmSync(writtenPath, { force: true });
      rmSync(locatorPath, { force: true });
      return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: verification.reasonCodes[0] };
    }
    return {
      schema: HOST_RESULT_SCHEMA, status: "written", provider: normalized.provider,
      plugin: normalized.plugin, receiptId: verification.receiptId,
      requestSha256: hash(canonical(verification.request)),
    };
  } catch {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-OPERATION" };
  }
}

/**
 * Explicit opt-in receipt writer for a standalone gitless local copy (no Git checkout present).
 * Never claims `local-development` Git provenance; writes an honest `unattested-local-copy`
 * receipt verified against the physical installed tree and protected-file graph.
 */
export function writeUnattestedLocalCopyInstalledPluginReceipt(input, {
  receiptDirectory = defaultReceiptDirectory(input?.provider),
  platform = process.platform,
} = {}) {
  const protectedPaths = input?.protectedPaths ?? INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[input?.provider];
  const normalized = {
    provider: input?.provider,
    plugin: input?.plugin,
    installedPluginRoot: input?.installedPluginRoot,
    protectedPaths,
  };
  if (!Object.hasOwn(INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER, normalized.provider)
    || !ID.test(normalized.plugin?.name ?? "") || !VERSION.test(normalized.plugin?.version ?? "")
    || typeof normalized.installedPluginRoot !== "string" || !isAbsolute(normalized.installedPluginRoot)
    || !Array.isArray(protectedPaths) || protectedPaths.length === 0 || !protectedPaths.every((path) => SAFE_PATH.test(path))
    || new Set(protectedPaths).size !== protectedPaths.length || [...protectedPaths].sort().join("\0") !== protectedPaths.join("\0")) {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-INPUT" };
  }
  try {
    const installedRoot = realpathSync(normalized.installedPluginRoot);
    const directory = assertExternalDirectory(receiptDirectory, installedRoot, installedRoot, platform);
    const binding = locatorBinding({ ...normalized, installedPluginRoot: installedRoot });
    const locator = {
      schema: "pipeline.installed-plugin-unattested-locator.v1",
      ...binding,
      sourceClass: "unattested-local-copy",
    };
    const locatorPath = writeAtomic(directory.path, locatorName(binding), Buffer.from(`${JSON.stringify(locator)}\n`), platform);
    let writtenPath = null;
    const verification = verifyInstalledPluginAttestation({
      provider: normalized.provider,
      plugin: normalized.plugin,
      installedPluginRoot: installedRoot,
      source: { class: "unattested-local-copy" },
      protectedPaths,
    }, {
      platform,
      readExternalReceipt(request) {
        const protectedFiles = protectedPaths.map((path) => {
          const snapshot = readFileSync(join(installedRoot, path));
          return { path, sha256: hash(snapshot) };
        });
        const unsigned = {
          schema: RECEIPT_SCHEMA,
          provider: request.provider,
          plugin: request.plugin,
          installed: {
            physicalRootPathSha256: request.physicalRootPathSha256,
            physicalRootIdentitySha256: request.physicalRootIdentitySha256,
            contentSha256: request.installedContentSha256,
          },
          source: { class: "unattested-local-copy", note: "explicit-operator-gitless-copy" },
          protected: { graphSha256: request.protectedGraphSha256, files: protectedFiles },
        };
        const receipt = { ...unsigned, receiptId: hash(canonical(unsigned)) };
        writtenPath = writeAtomic(directory.path, receiptName(request), Buffer.from(`${JSON.stringify(receipt)}\n`), platform);
        return readAuthorityFile(writtenPath, platform);
      },
    });
    if (verification.status !== "verified") {
      if (writtenPath !== null) rmSync(writtenPath, { force: true });
      rmSync(locatorPath, { force: true });
      return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: verification.reasonCodes[0] };
    }
    return {
      schema: HOST_RESULT_SCHEMA,
      status: "written",
      sourceClass: "unattested-local-copy",
      provider: normalized.provider,
      plugin: normalized.plugin,
      receiptId: verification.receiptId,
      requestSha256: hash(canonical(verification.request)),
    };
  } catch {
    return { schema: HOST_RESULT_SCHEMA, status: "rejected", reason: "IPA-HOST-OPERATION" };
  }
}
