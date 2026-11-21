// SPDX-License-Identifier: SUL-1.0

/**
 * Observe loaded Pipeline update availability independently of repository
 * branch/upstream freshness. Remote objects land only in a disposable bare
 * repository; this helper never mutates project or loaded-plugin refs, config,
 * index, or worktree. The code lives in lib so a hook reaches it without importing
 * scripts/ (candidate 33 layer order); scripts/ruleset-freshness.mjs and
 * hooks/staleness-check.mjs import and re-export the same names.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  comparePipelineVersions,
  evaluateRulesetUpdatePolicy,
  readRulesetUpdatePolicy,
} from "./ruleset-update-policy-core.mjs";
import {
  readProjectPipelineUpdateAlphaRef,
  readProjectPipelineUpdateChannel,
  readProjectPipelineUpdateRef,
  resolvePipelineUpdateChannel,
} from "./pipeline-update-channel-core.mjs";

export const PLUGIN_ID = "pipeline-core@agent-pipeline";
export const PIPELINE_UPDATE_AVAILABILITY_SCHEMA =
  "pipeline.pipeline-update-availability.v1";

/** Marketplace URL resolver retained as the shared, read-only source boundary. */
export function resolveMarketplaceUrl({ settingsPath, pluginId = PLUGIN_ID }) {
  let settings;
  try {
    settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  } catch {
    return null;
  }
  const marketplaceName = pluginId.split("@")[1];
  if (!marketplaceName) return null;
  const source = settings?.extraKnownMarketplaces?.[marketplaceName]?.source;
  if (source?.source === "github" && typeof source.repo === "string" && source.repo !== "") {
    return `https://github.com/${source.repo}.git`;
  }
  if (source?.source === "gitlab" && typeof source.repo === "string" && source.repo !== "") {
    const host = typeof source.host === "string" && source.host !== ""
      ? source.host
      : "gitlab.com";
    return `https://${host}/${source.repo}.git`;
  }
  return null;
}

export const OID = /^[0-9a-f]{40}$/iu;
export const DEFAULT_TIMEOUT_MS = 30_000;
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_RELATIVE_PATH = "plugins/pipeline-core/.codex-plugin/plugin.json";

export function run(command, args, options = {}) {
  return (options.spawn ?? spawnSync)(command, args, {
    cwd: options.cwd,
    encoding: "utf8",
    timeout: options.timeout ?? 5_000,
    // spawnSync's default killSignal (SIGTERM) can be trapped or otherwise
    // ignored by a stuck child (observed with `git` against a hung remote),
    // in which case spawnSync blocks until the child actually exits instead
    // of settling near `timeout` -- the "unsettled top-level await" hang.
    // SIGKILL cannot be trapped, so it guarantees the call settles.
    killSignal: options.killSignal ?? "SIGKILL",
    shell: false,
    env: options.env ?? process.env,
  });
}

export function git(repo, args, options = {}) {
  return run("git", ["-C", repo, ...args], { ...options, cwd: undefined });
}

function manifestIdentity(text) {
  try {
    const value = JSON.parse(text);
    return {
      version: typeof value?.version === "string" && value.version.trim() !== ""
        ? value.version
        : null,
      commit: OID.test(value?.gitCommitSha ?? "")
        ? value.gitCommitSha.toLowerCase()
        : null,
    };
  } catch {
    return { version: null, commit: null };
  }
}

function loadedIdentity(options = {}) {
  const pluginRoot = resolve(options.pluginRoot ?? PLUGIN_ROOT);
  let manifest = { version: null, commit: null };
  try {
    manifest = manifestIdentity(readFileSync(join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"));
  } catch {
    manifest = { version: null, commit: null };
  }
  const version = options.loadedVersion ?? manifest.version;
  let commit = options.loadedCommit ?? options.loadedSha ?? manifest.commit;
  let commitSource = options.loadedCommit || options.loadedSha
    ? "explicit"
    : manifest.commit
      ? "loaded-plugin-manifest"
      : null;
  if (!commit) {
    const observed = git(pluginRoot, ["rev-parse", "--verify", "HEAD"], options);
    const candidate = String(observed.stdout ?? "").trim().toLowerCase();
    if (observed.status === 0 && OID.test(candidate)) {
      commit = candidate;
      commitSource = "loaded-plugin-git";
    }
  }
  if (!OID.test(commit ?? "")) {
    commit = null;
    commitSource = null;
  }
  return { version, commit, commitSource, pluginRoot };
}

export function result(status, fields = {}) {
  const updateAvailable = status === "update-available";
  const policyDisposition = fields.policyDisposition
    ?? evaluateRulesetUpdatePolicy(null, fields.loaded);
  return {
    schema: PIPELINE_UPDATE_AVAILABILITY_SCHEMA,
    status,
    pipelineUpdateAvailability: status,
    channel: fields.channel?.channel ?? null,
    channelSource: fields.channel?.source ?? null,
    // On a failed ls-remote (timeout / remote-unavailable) nothing was selected,
    // but the effective ref was the one asked for, so it is reported.
    ref: fields.selected?.ref
      ?? (["timeout", "remote-unavailable"].includes(fields.reason) ? fields.refInfo?.ref ?? null : null),
    refSource: fields.refInfo?.refSource ?? null,
    refDiagnostic: fields.refInfo?.refDiagnostic ?? null,
    version: fields.selected?.version ?? null,
    commit: fields.selected?.commit ?? null,
    loaded: {
      version: fields.loaded?.version ?? null,
      commit: fields.loaded?.commit ?? null,
      commitSource: fields.loaded?.commitSource ?? null,
    },
    marketplace: {
      version: fields.marketplace?.version ?? null,
      commit: fields.marketplace?.commit ?? null,
    },
    updateAvailable,
    updateRecommended: updateAvailable || policyDisposition.blocking,
    policyDisposition,
    blocking: policyDisposition.blocking,
    reason: fields.reason ?? null,
  };
}

function validTag(ref) {
  const numeric = "(?:0|[1-9]\\d*)";
  const match = String(ref).match(new RegExp(`^refs/tags/v(${numeric}\\.${numeric}\\.${numeric})(?:-beta\\.(${numeric}))?$`, "u"));
  if (!match) return null;
  return {
    core: match[1],
    beta: match[2] === undefined ? null : Number(match[2]),
    version: `${match[1]}${match[2] === undefined ? "" : `-beta.${match[2]}`}`,
  };
}

function selectedTagFromRemote(output, channel) {
  const tags = new Map();
  let ambiguous = false;
  for (const line of String(output ?? "").trim().split("\n")) {
    const match = line.match(/^([0-9a-f]{40})\s+(refs\/tags\/[^\s^]+)(\^\{\})?$/iu);
    if (!match) continue;
    const [, commit, ref, peeled] = match;
    const parsed = validTag(ref);
    if (!parsed) continue;
    const current = tags.get(ref) ?? { ref, ...parsed, commit: null, peeled: null };
    const field = peeled ? "peeled" : "commit";
    const oid = commit.toLowerCase();
    if (current[field] !== null && current[field] !== oid) ambiguous = true;
    current[field] = oid;
    tags.set(ref, current);
  }
  if (ambiguous) return { selected: null, reason: "channel-ambiguous" };
  const candidates = [...tags.values()]
    .map((tag) => ({ ref: tag.ref, version: tag.version, commit: tag.peeled ?? tag.commit }))
    .filter((tag) => OID.test(tag.commit ?? ""));
  const descending = (left, right) => {
    const compared = comparePipelineVersions(left.version, right.version);
    return compared === null ? 0 : -compared;
  };
  if (channel === "stable") {
    const finals = candidates.filter((tag) => validTag(tag.ref)?.beta === null);
    finals.sort(descending);
    return finals[0]
      ? { selected: finals[0], reason: null }
      : { selected: null, reason: "channel-unavailable" };
  }

  const betas = candidates.filter((tag) => validTag(tag.ref)?.beta !== null);
  betas.sort(descending);
  return betas[0]
    ? { selected: betas[0], reason: null }
    : { selected: null, reason: "channel-unavailable" };
}

const DEFAULT_CHANNEL_REF = "refs/heads/main";
// Module-level handle so inspect can shadow `result` locally.
const resultBase = (status, fields) => result(status, fields);

/**
 * Effective branch ref for a resolved channel (PO decision #25): the built-in
 * default (`refs/heads/main`, unchanged for every channel) unless the persisted
 * per-channel override is valid. An invalid override never throws; it yields a
 * typed diagnostic and the default. Returns null when the channel is not ready.
 */
function effectiveChannelRef(channel) {
  if (channel?.status !== "ready") return null;
  const override = channel.refOverride;
  if (override?.status === "ready") {
    return { ref: override.ref, refSource: "configured", refDiagnostic: null };
  }
  return {
    ref: DEFAULT_CHANNEL_REF,
    refSource: "default",
    refDiagnostic: override?.status === "unknown" ? override.reason ?? "invalid-channel-ref" : null,
  };
}

/**
 * `channel` is the full resolved channel-config object. Alpha follows main,
 * beta selects a prerelease tag on main, and stable selects a final tag.
 */
function selectedChannelTarget(remoteUrl, channel, options) {
  const branchRef = effectiveChannelRef(channel)?.ref ?? DEFAULT_CHANNEL_REF;
  const escapedRef = branchRef.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const selectors = channel.channel === "alpha"
    ? [branchRef]
    : [branchRef, "refs/tags/*"];
  const remote = run("git", ["ls-remote", remoteUrl, ...selectors], {
    ...options,
    timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (remote.status !== 0) {
    return { selected: null, reason: remote.error?.code === "ETIMEDOUT" || remote.signal ? "timeout" : "remote-unavailable" };
  }
  if (channel.channel === "alpha") {
    const ref = branchRef;
    const line = String(remote.stdout ?? "").trim().match(new RegExp(`^([0-9a-f]{40})\\s+${escapedRef}$`, "imu"));
    return line
      ? { selected: { ref, version: null, commit: line[1].toLowerCase() }, reason: null }
      : { selected: null, reason: "channel-unavailable" };
  }
  if (channel.channel === "beta" || channel.channel === "stable") {
    const prefix = channel.channel;
    const mainLines = String(remote.stdout ?? "").trim().split("\n")
      .filter((line) => line.endsWith(`\t${branchRef}`));
    if (mainLines.length !== 1) {
      return { selected: null, reason: mainLines.length ? `${prefix}-main-ambiguous` : `${prefix}-main-unavailable` };
    }
    const main = mainLines[0].match(new RegExp(`^([0-9a-f]{40})\\s+${escapedRef}$`, "iu"));
    if (!main) return { selected: null, reason: `${prefix}-main-ambiguous` };
    const tag = selectedTagFromRemote(remote.stdout, channel.channel);
    if (!tag.selected) {
      const reason = channel.channel === "beta"
        ? tag.reason === "channel-ambiguous" ? "beta-tag-ambiguous" : "beta-tag-unavailable"
        : tag.reason;
      return { selected: null, reason };
    }
    return {
      selected: tag.selected,
      baseline: { ref: branchRef, version: null, commit: main[1].toLowerCase() },
      reason: null,
    };
  }
}

/**
 * Bridge lifecycle-owned distribution topology into the closed channel
 * resolver. Only the persisted project field may override the trusted
 * distribution default; no caller-provided channel, URL, or Git ref crosses
 * this boundary.
 */
export function resolvePipelineUpdateChannelConfig(repoPath, options = {}) {
  const base = {
    projectConfig: options.projectConfig ?? readProjectPipelineUpdateChannel(repoPath),
    alphaRefConfig: options.alphaRefConfig ?? readProjectPipelineUpdateAlphaRef(repoPath),
    distributionTopology: options.distributionTopology,
    selfApplication: options.selfApplication === true,
  };
  const first = resolvePipelineUpdateChannel(base);
  if (first.status !== "ready") return first;
  // PO decision #25: the optional per-channel ref override comes only from the
  // same persisted project configuration as the channel -- never from the
  // user's working-repository branch or any caller-provided Git ref string.
  let refConfig;
  try {
    refConfig = options.refConfig ?? readProjectPipelineUpdateRef(repoPath, first.channel);
  } catch {
    refConfig = { status: "unknown", ref: null, reason: "channel-unavailable" };
  }
  return resolvePipelineUpdateChannel({ ...base, refConfig });
}

function statusFromVersions(loadedVersion, marketplaceVersion) {
  const compared = comparePipelineVersions(loadedVersion, marketplaceVersion);
  if (compared === null) return null;
  if (compared < 0) return "update-available";
  if (compared > 0) return "local-ahead";
  return "current";
}

function relation(counts) {
  const match = String(counts.stdout ?? "").trim().match(/^(\d+)\s+(\d+)$/u);
  if (counts.status !== 0 || !match) return null;
  const ahead = Number(match[1]);
  const behind = Number(match[2]);
  if (ahead === 0 && behind === 0) return "current";
  if (ahead === 0) return "update-available";
  if (behind === 0) return "local-ahead";
  return null;
}

function pluginObjectPath(pluginRoot, options) {
  const observed = git(pluginRoot, ["rev-parse", "--git-path", "objects"], options);
  const raw = String(observed.stdout ?? "").trim();
  if (observed.status !== 0 || raw === "") return null;
  return isAbsolute(raw) ? raw : resolve(pluginRoot, raw);
}

function readMarketplaceVersion(temporary, env, options) {
  const path = options.marketplaceManifestPath ?? MANIFEST_RELATIVE_PATH;
  const observed = run("git", [
    "--git-dir",
    temporary,
    "show",
    `refs/pipeline/marketplace:${path}`,
  ], { ...options, env });
  return observed.status === 0 ? manifestIdentity(observed.stdout).version : null;
}

function compareLoadedToMarketplace(temporary, env, loaded, marketplace, options) {
  if (loaded.commit) {
    const localRef = run("git", [
      "--git-dir",
      temporary,
      "update-ref",
      "refs/pipeline/loaded",
      loaded.commit,
    ], { ...options, env });
    if (localRef.status === 0) {
      const status = relation(run("git", [
        "--git-dir",
        temporary,
        "rev-list",
        "--left-right",
        "--count",
        "refs/pipeline/loaded...refs/pipeline/marketplace",
      ], { ...options, env }));
      if (status) return { status, reason: null };
      return { status: "unknown", reason: "loaded-marketplace-diverged" };
    }
  }
  const versionStatus = statusFromVersions(loaded.version, marketplace.version);
  return versionStatus
    ? { status: versionStatus, reason: loaded.commit ? "loaded-commit-unavailable" : "version-comparison" }
    : { status: "unknown", reason: "loaded-comparison-unavailable" };
}

function tagMainRelation(temporary, env, channel, options) {
  const counts = run("git", [
    "--git-dir", temporary, "rev-list", "--left-right", "--count",
    "refs/pipeline/marketplace...refs/pipeline/channel-main",
  ], { ...options, env });
  const match = String(counts.stdout ?? "").trim().match(/^(\d+)\s+(\d+)$/u);
  if (counts.status !== 0 || !match) return `${channel}-ancestry-unavailable`;
  return Number(match[1]) === 0 ? null : `${channel}-tag-outside-main`;
}

export function inspectPipelineUpdateAvailability(repoPath, options = {}) {
  const repo = resolve(repoPath);
  const loaded = loadedIdentity(options);
  const channel = resolvePipelineUpdateChannelConfig(repo, {
    ...options,
    pluginRoot: loaded.pluginRoot,
  });
  const refInfo = effectiveChannelRef(channel);
  // Every result below carries the effective ref and its source.
  const result = (status, fields = {}) => resultBase(status, { ...fields, refInfo });
  const settingsPath = options.settingsPath ?? join(repo, ".claude", "settings.json");
  const remoteUrl = options.remoteUrl ?? resolveMarketplaceUrl({ settingsPath });
  const policy = options.policy !== undefined
    ? options.policy
    : readRulesetUpdatePolicy(options.policyPath ?? join(loaded.pluginRoot, "config", "ruleset-update-policy.v1.json"));
  if (channel.status !== "ready") {
    const policyDisposition = evaluateRulesetUpdatePolicy(policy, loaded);
    return result("unknown", { loaded, channel, policyDisposition, reason: "channel-unavailable" });
  }
  if (!remoteUrl) {
    const policyDisposition = evaluateRulesetUpdatePolicy(policy, loaded);
    return result("unknown", { loaded, channel, policyDisposition, reason: "channel-unavailable" });
  }
  const target = selectedChannelTarget(remoteUrl, channel, options);
  if (!target.selected) {
    const policyDisposition = evaluateRulesetUpdatePolicy(policy, loaded);
    return result("unknown", {
      loaded,
      channel,
      policyDisposition,
      reason: target.reason,
    });
  }
  const selected = target.selected;

  const temporary = mkdtempSync(join(tmpdir(), "pipeline-update-availability-"));
  try {
    const init = run("git", ["init", "--bare", "--quiet", temporary], options);
    if (init.status !== 0) {
      return result("unknown", {
        loaded,
        channel,
        selected,
        marketplace: { version: selected.version, commit: selected.commit },
        policyDisposition: evaluateRulesetUpdatePolicy(policy, loaded),
        reason: "comparison-init-failed",
      });
    }
    const alternate = pluginObjectPath(loaded.pluginRoot, options);
    const env = {
      ...process.env,
      ...(alternate ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: alternate } : {}),
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const fetch = run("git", [
      "--git-dir",
      temporary,
      "-c",
      "maintenance.auto=false",
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      remoteUrl,
      `${selected.commit}:refs/pipeline/marketplace`,
      ...(target.baseline ? [`${target.baseline.commit}:refs/pipeline/channel-main`] : []),
    ], {
      ...options,
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      env,
    });
    if (fetch.status !== 0) {
      return result("unknown", {
        loaded,
        channel,
        selected,
        marketplace: { version: selected.version, commit: selected.commit },
        policyDisposition: evaluateRulesetUpdatePolicy(policy, loaded),
        reason: fetch.error?.code === "ETIMEDOUT" || fetch.signal
          ? "timeout"
          : "remote-object-unavailable",
      });
    }
    const marketplace = {
      version: options.marketplaceVersion ?? selected.version ?? readMarketplaceVersion(temporary, env, options),
      commit: selected.commit,
    };
    if (target.baseline) {
      const ancestryReason = tagMainRelation(temporary, env, channel.channel, options);
      if (ancestryReason) {
        return result("unknown", {
          loaded, marketplace, channel,
          selected: { ...selected, version: marketplace.version },
          policyDisposition: evaluateRulesetUpdatePolicy(policy, loaded),
          reason: ancestryReason,
        });
      }
    }
    const compared = compareLoadedToMarketplace(temporary, env, loaded, marketplace, options);
    const policyDisposition = evaluateRulesetUpdatePolicy(policy, loaded);
    return result(compared.status, {
      loaded,
      marketplace,
      channel,
      selected: { ...selected, version: marketplace.version },
      policyDisposition,
      reason: compared.reason,
    });
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}
