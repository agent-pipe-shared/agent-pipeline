// SPDX-License-Identifier: SUL-1.0

/**
 * Plugin identity, registry and runner observation for the pipeline-start preflight.
 * Moved byte-exact out of scripts/pipeline-start-preflight.mjs (candidate 33 layer order: lib imports
 * only lib); the script keeps its command line and re-exports every name it exported before.
 */
import { spawnSyncClosed as spawnSync } from "./sync-process.mjs";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { observeRunnerPublicCoreIdentity, snapshotPhysicalPluginRoot } from "./public-core-observation.mjs";
import { parseYaml } from "./yaml-lite.mjs";

function collectRelativeFiles(rootDir, subdirs = ["agents", "skills", "templates"]) {
  const files = [];
  for (const subdir of subdirs) {
    const dir = resolve(rootDir, subdir);
    if (!existsSync(dir)) continue;
    const walk = (current, rel) => {
      let entries;
      try {
        entries = readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
        const full = resolve(current, entry.name);
        if (entry.isDirectory()) {
          walk(full, entryRel);
        } else if (entry.isFile()) {
          files.push(`${subdir}/${entryRel}`);
        }
      }
    };
    walk(dir, "");
  }
  return files;
}

export function observeDutyNotRuntimeLive({ checkoutPluginRoot, installedPluginRoot, read = readFileSync }) {
  if (!checkoutPluginRoot || !installedPluginRoot) {
    return { status: "not-applicable" };
  }
  try {
    if (realpathSync(resolve(checkoutPluginRoot)) === realpathSync(resolve(installedPluginRoot))) {
      return { status: "in-force" };
    }
  } catch {
    if (resolve(checkoutPluginRoot) === resolve(installedPluginRoot)) {
      return { status: "in-force" };
    }
  }
  if (!existsSync(checkoutPluginRoot) || !existsSync(installedPluginRoot)) {
    return { status: "not-applicable" };
  }
  const checkoutFiles = collectRelativeFiles(checkoutPluginRoot);
  const installedFiles = collectRelativeFiles(installedPluginRoot);
  const allFiles = [...new Set([...checkoutFiles, ...installedFiles])].sort();
  const differingFiles = [];
  for (const file of allFiles) {
    const checkoutPath = resolve(checkoutPluginRoot, file);
    const installedPath = resolve(installedPluginRoot, file);
    if (!existsSync(checkoutPath) || !existsSync(installedPath)) {
      differingFiles.push(file);
      continue;
    }
    try {
      const b1 = read(checkoutPath);
      const b2 = read(installedPath);
      if (Buffer.compare(Buffer.from(b1), Buffer.from(b2)) !== 0) {
        differingFiles.push(file);
      }
    } catch {
      differingFiles.push(file);
    }
  }
  if (differingFiles.length > 0) {
    return { status: "differing", diagnostic: "DUTY-NOT-RUNTIME-LIVE", differingFiles };
  }
  return { status: "in-force" };
}

export const PLUGIN_ID = "pipeline-core@agent-pipeline";

export const LOCAL_PLUGIN_ID = "pipeline-core@agent-pipeline-local";

export function readInstalledPluginList(runner, { spawnSyncFn = spawnSync } = {}) {
  const executable = runner === "claude" ? "claude" : runner === "antigravity" ? "agy" : "codex";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = spawnSyncFn(executable, ["plugin", "list", "--json"], {
      encoding: "utf8",
      shell: false,
      timeout: 15_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      // The host CLI is a Node program: under the Codex `:workspace` sandbox it delivers nothing on a stdout pipe (sync-process.mjs).
      outputThroughFiles: true,
    });
    if (result.status === 0 && typeof result.stdout === "string") return result.stdout;
  }
  return null;
}

/** Reads the host's own `~/.claude/plugins/known_marketplaces.json` (Claude-only registry). */
export function readClaudeKnownMarketplaces() {
  return readFileSync(resolve(homedir(), ".claude", "plugins", "known_marketplaces.json"), "utf8");
}

/**
 * Codex's `plugin list --json` entry carries its own `source`/`marketplaceSource`
 * fields (unlike Claude's, which has no such fields and needs the host's separate
 * `known_marketplaces.json` registry instead -- see `claudeLocalDevelopmentAttested`),
 * so attestation here is a pure function of the candidate entry itself: both its
 * `marketplaceSource` and `source` report "local", and the entry's own installed
 * path resolves under that exact local marketplace root. Extracted so the
 * precedence check below can attest a LOCAL candidate before a match is chosen.
 */
function codexExactLocalSource(entry) {
  return entry?.marketplaceSource?.sourceType === "local"
    && typeof entry.marketplaceSource.source === "string"
    && isAbsolute(entry.marketplaceSource.source)
    && resolve(entry.marketplaceSource.source) === entry.marketplaceSource.source
    && entry?.source?.source === "local"
    && typeof entry.source.path === "string"
    && isAbsolute(entry.source.path)
    && resolve(entry.source.path) === entry.source.path
    && resolve(entry.marketplaceSource.source, "plugins", "pipeline-core") === entry.source.path;
}

/**
 * NVA-PLUGIN-PRECEDENCE: the Codex mirror of the Claude precedence rule
 * (`claudeAttestedLocalWinsOverOfficial`'s comment carries the full reasoning --
 * an attested local-development install is an explicit, machine-local act of
 * intent that outranks a released install of the SAME repository). Same shape,
 * same restriction -- exactly one eligible local entry, exactly one eligible
 * official entry, and the local entry itself attested -- only the attestation
 * SOURCE differs (the entry's own fields here, the host registry there), because
 * that is the only place the two runners' `plugin list --json` payloads diverge.
 * It does NOT collapse two entries of the SAME class: those stay ambiguous via
 * the check that follows, unchanged.
 */
function codexAttestedLocalWinsOverOfficial(localMatches, officialMatches) {
  return localMatches.length === 1
    && officialMatches.length === 1
    && codexExactLocalSource(localMatches[0]);
}

function installedPipelineIdentityCodex(payload) {
  if (!Array.isArray(payload?.installed)) return null;
  const eligible = (entry) =>
    [PLUGIN_ID, LOCAL_PLUGIN_ID].includes(entry?.pluginId)
    && entry?.name === "pipeline-core"
    && entry?.marketplaceName === entry.pluginId.slice("pipeline-core@".length)
    && entry?.installed === true
    && entry?.enabled === true
    && typeof entry?.version === "string"
    && entry.version.trim() !== "";
  const localMatches = payload.installed.filter((entry) =>
    eligible(entry) && entry.pluginId === LOCAL_PLUGIN_ID);
  const officialMatches = payload.installed.filter((entry) =>
    eligible(entry) && entry.pluginId === PLUGIN_ID);
  if (codexAttestedLocalWinsOverOfficial(localMatches, officialMatches)) {
    return { version: localMatches[0].version, source: "local-development" };
  }
  if (localMatches.length + officialMatches.length > 1) {
    return { version: null, source: "unknown", ambiguous: true };
  }
  if (localMatches.length + officialMatches.length !== 1) return null;
  const matches = localMatches.length === 1 ? localMatches : officialMatches;
  const entry = matches[0];
  const exactLocalSource = codexExactLocalSource(entry);
  if (entry.pluginId === LOCAL_PLUGIN_ID && !exactLocalSource) return null;
  let source = "unknown";
  if (entry?.marketplaceSource?.sourceType === "git") {
    source = "remote";
  } else if (exactLocalSource) {
    source = "local-development";
  }
  return { version: entry.version, source };
}

/**
 * The registered marketplace name is the substring of `id`/`pluginId` after
 * the `@` -- the same convention both runners use (`pipeline-core@<name>`).
 */
function claudeMarketplaceName(id) {
  const at = id.indexOf("@");
  return at === -1 ? "" : id.slice(at + 1);
}

/**
 * Claude's `plugin list --json` carries no source/marketplaceSource fields
 * (unlike Codex), so a `local-development` claim can only be attested via
 * the host's own `known_marketplaces.json` registry: the marketplace this
 * id was installed from must be a `directory` source with an absolute,
 * normalized path. `projectPath` on the list entry is NOT usable for this --
 * it was measured to be populated identically for a github-sourced install.
 */
function claudeLocalDevelopmentAttested(entry, knownMarketplaces) {
  let registry;
  try {
    registry = JSON.parse(knownMarketplaces());
  } catch {
    return false;
  }
  if (registry === null || typeof registry !== "object" || Array.isArray(registry)) return false;
  const source = registry[claudeMarketplaceName(entry.id)]?.source;
  return source?.source === "directory"
    && typeof source.path === "string"
    && isAbsolute(source.path)
    && resolve(source.path) === source.path;
}

/**
 * PO decision 2026-08-11 (backlog/items/2026-08-11-preflight-user-and-matching-
 * project-scope-still-collide-as-ambiguous.md, option 2): a repo-committed
 * `scope: "project"` registration is a team decision and beats a machine-wide
 * `user`/`local`/absent-scope default for the SAME id -- it must shadow those
 * entries rather than merely coexist and trip ambiguity. Within one id-class's
 * already cwd-filtered eligible entries, if any `scope: "project"` entries are
 * present, they alone determine that id-class's count; non-project entries for
 * the same id are dropped from consideration. This is never a hardcoded
 * "collapse to 1": two or more genuinely eligible project-scope entries for the
 * SAME id (a real registry duplicate) still count as ambiguous. Only when NO
 * project-scope entry is eligible for an id-class does the prior unconditional
 * behavior (every eligible entry counts) remain unchanged.
 */
function shadowProjectScope(entries) {
  const projectEntries = entries.filter((entry) => entry.scope === "project");
  return projectEntries.length > 0 ? projectEntries : entries;
}

/**
 * NVA-PLUGIN-PRECEDENCE (2026-08-16): the repository declares THAT it is governed;
 * the machine decides WHICH build provides it. An attested local-development
 * install (`claudeLocalDevelopmentAttested`) is an explicit, machine-local act of
 * intent -- someone built and registered this exact plugin tree on THIS machine --
 * and that act of intent outranks a released install of the SAME repository, so
 * the pair resolves rather than failing closed. This deliberately does NOT
 * extend to: an UNATTESTED local id (no proven intent, so the unconditional
 * ambiguity/fallthrough below still applies to it exactly as before this change),
 * or two entries of the SAME class (two eligible local entries, or two eligible
 * official entries, are a genuine registry duplicate, not an expression of
 * intent, and still fail closed as ambiguous via the check that follows).
 */
function claudeAttestedLocalWinsOverOfficial(localMatches, officialMatches, knownMarketplaces) {
  return localMatches.length === 1
    && officialMatches.length === 1
    && claudeLocalDevelopmentAttested(localMatches[0], knownMarketplaces);
}

function installedPipelineIdentityClaude(payload, knownMarketplaces, cwd) {
  if (!Array.isArray(payload)) return null;
  const eligible = (entry) =>
    [PLUGIN_ID, LOCAL_PLUGIN_ID].includes(entry?.id)
    && entry?.enabled === true
    && typeof entry?.version === "string"
    && entry.version.trim() !== ""
    // A "project"-scope entry can only ever conflict with THIS session when it belongs to
    // the running project -- an enabled project-scope entry for an unrelated project on the
    // same host must never count toward this session's ambiguity check. Every other scope
    // ("user", "local", or the field absent) keeps its unconditional eligibility unchanged.
    && (entry?.scope !== "project"
      || (typeof entry?.projectPath === "string" && resolve(entry.projectPath) === resolve(cwd)));
  const localMatches = shadowProjectScope(payload.filter((entry) => eligible(entry) && entry.id === LOCAL_PLUGIN_ID));
  const officialMatches = shadowProjectScope(payload.filter((entry) => eligible(entry) && entry.id === PLUGIN_ID));
  if (claudeAttestedLocalWinsOverOfficial(localMatches, officialMatches, knownMarketplaces)) {
    return { version: localMatches[0].version, source: "local-development" };
  }
  if (localMatches.length + officialMatches.length > 1) {
    return { version: null, source: "unknown", ambiguous: true };
  }
  if (localMatches.length + officialMatches.length !== 1) return null;
  const matches = localMatches.length === 1 ? localMatches : officialMatches;
  const entry = matches[0];
  const isLocalId = entry.id === LOCAL_PLUGIN_ID;
  const attestedLocal = isLocalId && claudeLocalDevelopmentAttested(entry, knownMarketplaces);
  if (isLocalId && !attestedLocal) return null;
  return { version: entry.version, source: attestedLocal ? "local-development" : "unknown" };
}

export function installedPipelineIdentity(
  pluginList = () => readInstalledPluginList("codex"),
  runner = "codex",
  knownMarketplaces = readClaudeKnownMarketplaces,
  cwd = process.cwd(),
) {
  let payload;
  try {
    payload = JSON.parse(pluginList());
  } catch {
    return null;
  }
  return runner === "claude"
    ? installedPipelineIdentityClaude(payload, knownMarketplaces, cwd)
    : installedPipelineIdentityCodex(payload);
}

/**
 * C30G-D3: advice for a person when a Claude session has loaded a version of pipeline-core that the host plugin registry does
 * not list for this root (typically right after a plugin reload or update). It states the loaded version, the pipeline-core
 * versions the SAME plugin-list snapshot holds (`none` when it holds none or cannot be read) and the recovery. It is bounded text
 * only: no path from the list or the environment is printed, nextAction stays null (the Pipeline never guesses a source path or
 * treats a marketplace copy as its own provenance), and no attestation check is relaxed.
 */
export function describeClaudeRegistryBindingRepair({ version, pluginListSnapshot } = {}) {
  let listed = [];
  try {
    const entries = typeof pluginListSnapshot === "string" ? JSON.parse(pluginListSnapshot) : null;
    if (Array.isArray(entries)) {
      listed = [...new Set(entries
        .filter((entry) => [PLUGIN_ID, LOCAL_PLUGIN_ID].includes(entry?.id) && typeof entry?.version === "string")
        .map((entry) => entry.version.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 60))
        .filter((entry) => entry !== ""))];
    }
  } catch { /* an unreadable snapshot lists none */ }
  const shown = listed.length === 0 ? "none" : `${listed.slice(0, 5).join(", ")}${listed.length > 5 ? ` (+${listed.length - 5} more)` : ""}`;
  const loaded = String(version ?? "unknown").replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, 60);
  // The binding is null for more than a version gap (a second or disabled entry, a registration that is not a directory
  // source, an install path that is not the loaded root), so a listed loaded version gets its own wording.
  const recovery = listed.includes(loaded)
    ? `The registry lists the loaded version, but no single enabled entry binds to this loaded root through a directory marketplace registration. A person repairs or reinstalls the host registration for this marketplace so that exactly one enabled entry names this loaded root, restarts the session, and reruns the same preflight`
    : `The registry must list the loaded version before it can be attested. A person completes the host install or update for this marketplace so that the registry lists ${loaded}, restarts the session, and reruns the same preflight`;
  return `the loaded pipeline-core is ${loaded}, and the host plugin registry lists: ${shown}. ${recovery}; nothing here guesses a source path. See references/local-plugin-attestation.md, section "After a plugin reload or update".`;
}

export function installedPipelineVersion(pluginList = () => readInstalledPluginList("codex"), runner = "codex") {
  return installedPipelineIdentity(pluginList, runner)?.version ?? null;
}

/**
 * The ONE shared "which runner is executing THIS process" resolution --
 * `scripts/project-onboarding-v3.mjs` imports this rather than carrying a second
 * copy of the same expression (backlog: a-po-ceremony-in-the-po-s-own-terminal-
 * resolves-the-wrong-runner.md). Deliberately distinct from "which runner is
 * this project for" (the `runner` parameter validated throughout
 * lib/project-onboarding-v3.mjs) -- see that module's own
 * OnboardingRunnerRequiredError comment for why an environment read was tried
 * and reverted INSIDE that library; this is the legitimate CLI/session entry
 * boundary that comment itself names.
 *
 * Three POSITIVE session signals, not two-plus-an-else-branch: CLAUDECODE=1 is
 * Claude Code's own marker; ANTIGRAVITY_AGENT=1 / AI_AGENT=antigravity is
 * Antigravity's; CODEX_SESSION_ID / CODEX_THREAD_ID (the same pair
 * native-hook-failure-memory.mjs and codex-onboarding-launch.mjs already treat
 * as Codex's own session identity) is now Codex's. Only when NONE of the three
 * fire is this genuinely a signal-less shell -- most concretely a PO's own
 * attended terminal, which is no runner at all and must never be guessed at by
 * elimination. In exactly that state, and only then, `rootDir`/`read` (when
 * supplied) are consulted for the project's OWN declared `runners.default` --
 * never overriding an actual runner's positive signal, which would otherwise
 * silently move a real Codex session onto the wrong lane in a dual-runner
 * repository whose default is Claude. Falls back to "codex" (the historical
 * default) when the repository declares nothing, or when no `rootDir`/`read`
 * was supplied at all -- which is the deliberate choice this file's own
 * preflight call below makes: `observePipelineStartPreflight` never reads
 * `pipeline.user.yaml` (see its STATUS_SCOPE comment / SETUPSTATUS-1), so its
 * own no-signal state stays exactly as it was before this change.
 */
export function resolveActiveRunner({ env = process.env, rootDir = null, read = readFileSync } = {}) {
  if (env.CLAUDECODE === "1") return "claude";
  if (env.ANTIGRAVITY_AGENT === "1" || env.AI_AGENT === "antigravity") return "antigravity";
  const hasCodexSessionSignal = ["CODEX_SESSION_ID", "CODEX_THREAD_ID"]
    .some((key) => typeof env[key] === "string" && env[key] !== "");
  if (hasCodexSessionSignal) return "codex";
  if (rootDir) {
    try {
      const parsed = parseYaml(read(resolve(rootDir, "pipeline.user.yaml"), "utf8"));
      if (typeof parsed?.runners?.default === "string" && parsed.runners.default !== "") {
        return parsed.runners.default;
      }
    } catch { /* absent/unreadable/unparseable source: fall through to the historical default */ }
  }
  return "codex";
}

function observedCodexPluginIdentity(observation, plugin) {
  return observation?.schema === "pipeline.public-core-observation.v1"
    && observation.status === "ready"
    && observation.plugin?.name === plugin.name
    && observation.plugin?.version === plugin.version;
}

function publicReasonCodes(observation) {
  return Array.isArray(observation?.reasonCodes)
    ? observation.reasonCodes.filter((code) => typeof code === "string" && /^[A-Z0-9-]{3,80}$/.test(code))
    : [];
}

function snapshotReasonCode(error, fallback) {
  const code = error && typeof error === "object" ? error.code : null;
  return typeof code === "string" && /^SNT-A2-[A-Z0-9-]{3,80}$/u.test(code) ? code : fallback;
}

/**
 * Codex loads a cache copy but its local marketplace registry selects the
 * physical source directory. For a local-development installation, that
 * explicit registry selection is the operator authority equivalent to a
 * Claude/Antigravity direct directory root. It is admitted only when two
 * complete, non-symlink physical snapshots are byte-identical and their
 * Codex manifest declares the selected identity. No Git checkout is inferred
 * and no source path is taken from a consumer project.
 */
export function observeCodexRegistryContentBinding({
  registrySourcePluginRoot,
  installedPluginRoot,
  plugin,
  snapshot = snapshotPhysicalPluginRoot,
} = {}) {
  if (typeof registrySourcePluginRoot !== "string" || typeof installedPluginRoot !== "string"
    || !plugin || plugin.name !== "pipeline-core" || typeof plugin.version !== "string") {
    return { status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-BINDING-UNAVAILABLE"] };
  }
  try {
    const source = snapshot(registrySourcePluginRoot, { rootCode: "SNT-A2-SOURCE-ROOT-UNSAFE" });
    const installed = source.root === installedPluginRoot
      ? source
      : snapshot(installedPluginRoot, { rootCode: "SNT-A2-INSTALLED-ROOT-UNSAFE" });
    const sourceManifest = source.files.find((entry) => entry.path === ".codex-plugin/plugin.json");
    const installedManifest = installed.files.find((entry) => entry.path === ".codex-plugin/plugin.json");
    if (!sourceManifest || !installedManifest || sourceManifest.sha256 !== installedManifest.sha256
      || source.contentSha256 !== installed.contentSha256
      || typeof source.contentSha256 !== "string" || !/^[0-9a-f]{64}$/u.test(source.contentSha256)) {
      return { status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-CONTENT-MISMATCH"] };
    }
    const manifest = JSON.parse(Buffer.from(sourceManifest.bytes).toString("utf8"));
    if (manifest?.name !== plugin.name || manifest?.version !== plugin.version) {
      return { status: "unavailable", reasonCodes: ["IPA-HOST-REGISTRY-MANIFEST-MISMATCH"] };
    }
    return { status: "ready", reasonCodes: [], contentSha256: source.contentSha256 };
  } catch (error) {
    return { status: "unavailable", reasonCodes: [snapshotReasonCode(error, "IPA-HOST-REGISTRY-CONTENT-UNAVAILABLE")] };
  }
}

/**
 * The Codex registry selects the marketplace copy. A gitless copy needs a
 * separate, clean Git checkout that observes byte-identically against it;
 * otherwise preflight must not emit a writer argv that will fail readback.
 */
export function resolveCodexAttestationSourceForPreflight({
  cwd,
  registrySourcePluginRoot,
  plugin,
  // Match the writer's own runner-neutral observation exactly.  The Codex
  // host-specific observer additionally requires an App-Server binding that
  // a PO's host-postinstall command never has, and would make a valid action
  // fail before it is even rendered.
  observe = (input) => observeRunnerPublicCoreIdentity("codex", input),
} = {}) {
  if (typeof cwd !== "string" || typeof registrySourcePluginRoot !== "string"
    || !plugin || typeof plugin.name !== "string" || typeof plugin.version !== "string") {
    return { status: "unavailable", reasonCodes: ["IPA-HOST-SOURCE-UNAVAILABLE"] };
  }
  let registryObservation = null;
  try {
    registryObservation = observe({ sourcePluginRoot: registrySourcePluginRoot, installedPluginRoot: registrySourcePluginRoot });
  } catch { /* observer faults remain a closed, typed unavailable result */ }
  if (observedCodexPluginIdentity(registryObservation, plugin)) {
    return { status: "registry-source", sourcePluginRoot: null, reasonCodes: [] };
  }

  const checkoutPluginRoot = resolve(cwd, "plugins", "pipeline-core");
  let checkoutObservation = null;
  try {
    checkoutObservation = observe({ sourcePluginRoot: checkoutPluginRoot, installedPluginRoot: registrySourcePluginRoot });
  } catch { /* observer faults remain a closed, typed unavailable result */ }
  if (observedCodexPluginIdentity(checkoutObservation, plugin)) {
    return { status: "checkout-source", sourcePluginRoot: checkoutPluginRoot, reasonCodes: [] };
  }
  return {
    status: "unavailable",
    reasonCodes: [...new Set([
      "IPA-HOST-SOURCE-MISMATCH",
      ...publicReasonCodes(checkoutObservation),
      ...publicReasonCodes(registryObservation),
    ])],
  };
}
