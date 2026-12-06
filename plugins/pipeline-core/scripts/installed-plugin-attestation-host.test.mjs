// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as host from "./installed-plugin-attestation-host.mjs";
import { verifyInstalledPluginAttestation } from "../lib/installed-plugin-attestation.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import {
  HOST_RESULT_SCHEMA,
  INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER,
  installedPluginAttestationSetupCommand,
  readInstalledPluginAttestationSetup,
  readExternalInstalledPluginReceipt,
  resolveAntigravityRegistryInstalledRoot,
  verifyLocalDevelopmentInstalledPluginReceipt,
  writeClaudeRegistryInstalledPluginReceipt,
  writeCodexRegistryInstalledPluginReceipt,
  writeLocalDevelopmentInstalledPluginReceipt,
} from "./installed-plugin-attestation-host.mjs";
import { observePipelineStartPreflight } from "./pipeline-start-preflight.mjs";
import { planInstall as planPreCommitHookInstall, applyInstall as installPreCommitHook } from "./pre-commit-hook-install.mjs";
import { planInstall as planCommitMsgHookInstall, applyInstall as installCommitMsgHook } from "./commit-msg-hook-install.mjs";
import { observeAntigravityLoadedTopologyWithWiring } from "../lib/antigravity-topology-refresh-host.mjs";
import { observePublicCoreIdentity } from "../lib/public-core-observation.mjs";
import { planGovernanceScopeDecision, applyGovernanceScopeDecision } from "../lib/governance-scope.mjs";

const cases = [];
function check(name, run) {
  cases.push({ id: `IPH${String(cases.length + 1).padStart(2, "0")}`, name, run });
}

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function installMandatoryHooks(root) {
  const preCommitPlan = planPreCommitHookInstall({ rootDir: root });
  assert.equal(preCommitPlan.status, "ready", JSON.stringify(preCommitPlan));
  const preCommit = installPreCommitHook({ rootDir: root });
  assert.equal(preCommit.status, "installed", JSON.stringify(preCommit));

  const commitMsgPlan = planCommitMsgHookInstall({ rootDir: root });
  assert.equal(commitMsgPlan.status, "ready", JSON.stringify(commitMsgPlan));
  const commitMsg = installCommitMsgHook({ rootDir: root });
  assert.equal(commitMsg.status, "installed", JSON.stringify(commitMsg));
}

function fixture(provider = "codex") {
  const base = mkdtempSync(join(tmpdir(), "ipa-host-"));
  const sourceRoot = join(base, "source");
  const sourcePluginRoot = join(sourceRoot, "plugins", "pipeline-core");
  const antigravityConfigRoot = join(base, "antigravity-config");
  const antigravityWorkspaceRoot = join(base, "antigravity-workspace");
  const installedPluginRoot = provider === "antigravity"
    ? join(antigravityConfigRoot, "config", "plugins", "agent-pipeline-core")
    : join(base, "installed", "pipeline-core", "1.2.3-test.1");
  const receiptDirectory = join(base, "host", "receipts");
  const manifest = `${JSON.stringify({
    name: "pipeline-core", version: "1.2.3-test.1", description: "fixture",
    hooks: "./hooks/codex-hooks.json", author: { name: "fixture" }, license: "SUL-1.0",
    interface: { displayName: "Fixture" },
  }, null, 2)}\n`;
  for (const root of [sourcePluginRoot, installedPluginRoot]) {
    mkdirSync(join(root, ".codex-plugin"), { recursive: true });
    mkdirSync(join(root, ".claude-plugin"), { recursive: true });
    mkdirSync(join(root, "hooks"), { recursive: true });
    mkdirSync(join(root, "agents"), { recursive: true });
    mkdirSync(join(root, "skills", "critic-review"), { recursive: true });
    writeFileSync(join(root, ".codex-plugin", "plugin.json"), manifest);
    writeFileSync(join(root, ".claude-plugin", "plugin.json"), `${JSON.stringify({ name: "pipeline-core", version: "1.2.3-test.1", description: "fixture", author: { name: "fixture" }, license: "SUL-1.0" })}\n`);
    writeFileSync(join(root, "plugin.json"), `${JSON.stringify({ name: "agent-pipeline-core", version: "1.2.3-test.1", description: "fixture" })}\n`);
    writeFileSync(join(root, "hooks.json"), "{}\n");
    writeFileSync(join(root, "hooks", "codex-hooks.json"), "{}\n");
    writeFileSync(join(root, "hooks", "codex-pretool-guard.mjs"), "export const guard = true;\n");
    writeFileSync(join(root, "hooks", "guard-lifecycle-ready.mjs"), "export const guard = true;\n");
    writeFileSync(join(root, "hooks", "antigravity-pretool-guard.mjs"), "export const guard = true;\n");
    writeFileSync(join(root, "hooks", "antigravity-start-hint.mjs"), "export const start = true;\n");
    writeFileSync(join(root, "agents", "critic.md"), "critic\n");
    writeFileSync(join(root, "skills", "critic-review", "SKILL.md"), "review\n");
  }
  git(sourceRoot, ["init", "--initial-branch=feature/fixture"]);
  git(sourceRoot, ["remote", "add", "origin", "https://example.test/owner/plugin.git"]);
  git(sourceRoot, ["add", "."]);
  git(sourceRoot, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "fixture"]);
  if (provider === "antigravity") {
    mkdirSync(join(antigravityWorkspaceRoot, ".agents"), { recursive: true });
    writeFileSync(join(antigravityWorkspaceRoot, ".agents", "plugins.json"), `${JSON.stringify({ entries: [{ path: sourcePluginRoot }] })}\n`);
    writeFileSync(join(antigravityConfigRoot, "config", "import_manifest.json"), `${JSON.stringify({ imports: [{ name: "agent-pipeline-core", source: sourcePluginRoot }] })}\n`);
  }
  const protectedPaths = INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER[provider];
  const input = {
    provider, plugin: { name: "pipeline-core", version: "1.2.3-test.1" },
    sourcePluginRoot, installedPluginRoot, protectedPaths,
  };
  return { base, sourceRoot, sourcePluginRoot, installedPluginRoot, receiptDirectory, protectedPaths, input, antigravityConfigRoot, antigravityWorkspaceRoot, cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

check("post-install readback is runner-neutral and writes path-free receipts that the core verifies", (t) => {
 for (const provider of ["codex", "claude", "antigravity"]) {
  const repo = fixture(provider); t.after(repo.cleanup);
  const result = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory });
  assert.equal(result.status, "written", JSON.stringify(result));
  assert.equal(result.schema, HOST_RESULT_SCHEMA);
  const names = readdirSync(repo.receiptDirectory);
  assert.equal(names.length, 2);
  const receiptName = names.find((name) => !name.endsWith(".source.json"));
  const raw = readFileSync(join(repo.receiptDirectory, receiptName), "utf8");
  assert.equal(raw.includes(repo.base), false, "durable receipt must contain no host path");
  assert.equal(raw.includes("password"), false);
  const verified = verifyInstalledPluginAttestation({
    provider, plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot,
    source: { class: "local-development", sourcePluginRoot: repo.sourcePluginRoot }, protectedPaths: repo.protectedPaths,
  }, { readExternalReceipt: (request) => readExternalInstalledPluginReceipt(request, { receiptDirectory: repo.receiptDirectory }) });
  assert.equal(verified.status, "verified", JSON.stringify(verified));
  assert.equal(verified.receiptId, result.receiptId);
  const bootstrap = verifyLocalDevelopmentInstalledPluginReceipt({
    provider, plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot,
    ...(["antigravity", "claude"].includes(provider)
      ? { registryInstalledPluginRoot: repo.installedPluginRoot }
      : { registrySourcePluginRoot: repo.sourcePluginRoot }),
    protectedPaths: repo.protectedPaths,
  }, {
    receiptDirectory: repo.receiptDirectory,
    observe: (observation) => observePublicCoreIdentity(observation),
    ...(provider === "antigravity" ? {
      antigravityConfigRoot: repo.antigravityConfigRoot,
      antigravityWorkspaceRoot: repo.antigravityWorkspaceRoot,
    } : {}),
  });
  assert.equal(bootstrap.status, "verified", JSON.stringify(bootstrap));
 }
});

check("terminal-template attestation producer preserves Codex setupAction argv and verifies its receipt", (t) => {
  const repo = fixture("codex"); t.after(repo.cleanup);
  const launcher = join(repo.installedPluginRoot, "scripts", "installed-plugin-attestation-host.mjs");
  const command = installedPluginAttestationSetupCommand({
    provider: "codex", version: repo.input.plugin.version,
    installedPluginRoot: repo.installedPluginRoot, launcher,
  });
  assert.deepEqual(command.argv, [
    launcher, "write-local-from-codex-registry", "--version", repo.input.plugin.version,
    "--installed-plugin-root", repo.installedPluginRoot,
  ]);
  const pluginList = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
    version: repo.input.plugin.version, installed: true, enabled: true,
    source: { source: "local", path: repo.sourcePluginRoot },
    marketplaceSource: { sourceType: "local", source: dirname(dirname(repo.sourcePluginRoot)) },
  }], available: [] });
  assert.equal(writeCodexRegistryInstalledPluginReceipt({
    provider: "codex", plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot,
    protectedPaths: repo.protectedPaths,
  }, { receiptDirectory: repo.receiptDirectory, readPluginList: pluginList }).status, "written");
  const readback = readInstalledPluginAttestationSetup({
    provider: "codex", version: repo.input.plugin.version, installedPluginRoot: repo.installedPluginRoot,
  }, { receiptDirectory: repo.receiptDirectory, readPluginList: pluginList });
  assert.equal(readback.status, "verified", JSON.stringify(readback));
  assert.equal(readback.code, "IPA-HOST-RECEIPT-VERIFIED");
});

check("Codex accepts an exact real-directory marketplace copy bound to its clean Git source", (t) => {
  const repo = fixture("codex"); t.after(repo.cleanup);
  const marketplaceRoot = join(repo.base, "marketplace");
  const marketplacePluginRoot = join(marketplaceRoot, "plugins", "pipeline-core");
  cpSync(repo.sourcePluginRoot, marketplacePluginRoot, { recursive: true });

  const pluginList = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local",
    name: "pipeline-core",
    marketplaceName: "agent-pipeline-local",
    version: repo.input.plugin.version,
    installed: true,
    enabled: true,
    source: { source: "local", path: marketplacePluginRoot },
    marketplaceSource: { sourceType: "local", source: marketplaceRoot },
  }], available: [] });

  const command = installedPluginAttestationSetupCommand({
    provider: "codex",
    version: repo.input.plugin.version,
    sourcePluginRoot: repo.sourcePluginRoot,
    installedPluginRoot: repo.installedPluginRoot,
    launcher: join(repo.installedPluginRoot, "scripts", "installed-plugin-attestation-host.mjs"),
  });
  assert.equal(command.argv.includes("--source-plugin-root"), true);
  assert.equal(command.argv.includes(repo.sourcePluginRoot), true);

  const written = writeCodexRegistryInstalledPluginReceipt({
    provider: "codex",
    plugin: repo.input.plugin,
    sourcePluginRoot: repo.sourcePluginRoot,
    installedPluginRoot: repo.installedPluginRoot,
    protectedPaths: repo.protectedPaths,
  }, {
    receiptDirectory: repo.receiptDirectory,
    readPluginList: pluginList,
  });
  assert.equal(written.status, "written", JSON.stringify(written));

  const verified = verifyLocalDevelopmentInstalledPluginReceipt({
    provider: "codex",
    plugin: repo.input.plugin,
    installedPluginRoot: repo.installedPluginRoot,
    registrySourcePluginRoot: marketplacePluginRoot,
    protectedPaths: repo.protectedPaths,
  }, { receiptDirectory: repo.receiptDirectory });
  assert.equal(verified.status, "verified", JSON.stringify(verified));
});

check("readback is request-selected and a changed installed copy cannot reuse a receipt", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  assert.equal(writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory }).status, "written");
  writeFileSync(join(repo.installedPluginRoot, "agents", "critic.md"), "changed\n");
  const result = verifyInstalledPluginAttestation({
    provider: "codex", plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot,
    source: { class: "local-development", sourcePluginRoot: repo.sourcePluginRoot }, protectedPaths: repo.protectedPaths,
  }, { readExternalReceipt: (request) => readExternalInstalledPluginReceipt(request, { receiptDirectory: repo.receiptDirectory }) });
  assert.equal(result.status, "rejected");
  assert.ok(["IPA-LOCAL-SOURCE-MISMATCH", "IPA-LOCAL-SOURCE-UNVERIFIED"].includes(result.reasonCodes[0]));
});

check("receipt storage inside source or installed trees is rejected", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  for (const receiptDirectory of [join(repo.sourcePluginRoot, "receipts"), join(repo.installedPluginRoot, "receipts")]) {
    const result = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory });
    assert.equal(result.status, "rejected");
    assert.equal(result.reason, "IPA-HOST-OPERATION");
  }
});

check("dirty source, stale copy, and embedded credential origin fail before a receipt survives", (t) => {
  for (const mutate of [
    (repo) => writeFileSync(join(repo.sourcePluginRoot, "dirty.txt"), "dirty\n"),
    (repo) => writeFileSync(join(repo.installedPluginRoot, "agents", "critic.md"), "stale\n"),
    (repo) => {
      const gitRoot = dirname(dirname(repo.sourcePluginRoot));
      const config = join(gitRoot, ".git", "config");
      writeFileSync(config, readFileSync(config, "utf8").replace("https://example.test/owner/plugin.git", "https://user:secret@example.test/owner/plugin.git"));
    },
  ]) {
    const repo = fixture();
    try {
      mutate(repo);
      const result = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory });
      assert.equal(result.status, "rejected", JSON.stringify(result));
      assert.equal(readdirSync(repo.receiptDirectory).length, 0);
    } finally { repo.cleanup(); }
  }
});

check("bootstrap fails closed when its bound host locator is missing or stale", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  mkdirSync(repo.receiptDirectory, { recursive: true, mode: 0o700 });
  const input = { provider: "codex", plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot, protectedPaths: repo.protectedPaths };
  input.registrySourcePluginRoot = repo.sourcePluginRoot;
  assert.equal(verifyLocalDevelopmentInstalledPluginReceipt(input, { receiptDirectory: repo.receiptDirectory }).reasonCodes[0], "IPA-HOST-LOCATOR-UNAVAILABLE");
  assert.equal(writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory }).status, "written");
  const locatorName = readdirSync(repo.receiptDirectory).find((name) => name.endsWith(".source.json"));
  const locatorPath = join(repo.receiptDirectory, locatorName);
  const locator = JSON.parse(readFileSync(locatorPath, "utf8"));
  writeFileSync(locatorPath, `${JSON.stringify({ ...locator, installedRootPathSha256: "0".repeat(64) })}\n`, { mode: 0o600 });
  assert.equal(verifyLocalDevelopmentInstalledPluginReceipt(input, { receiptDirectory: repo.receiptDirectory }).reasonCodes[0], "IPA-HOST-LOCATOR-UNAVAILABLE");
});

check("unsupported provider and unsorted or escaping protected paths are refused", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  for (const input of [
    { ...repo.input, provider: "unknown" },
    { ...repo.input, protectedPaths: [...repo.protectedPaths].reverse() },
    { ...repo.input, protectedPaths: ["../secret"] },
  ]) assert.equal(writeLocalDevelopmentInstalledPluginReceipt(input, { receiptDirectory: repo.receiptDirectory }).reason, "IPA-HOST-INPUT");
});

check("an exact Codex local registry/cache binding needs no receipt and a divergent cache stays closed", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  const activation = planGovernanceScopeDecision({ rootDir: repo.sourceRoot, decision: "enroll", by: "Installed plugin preflight fixture" });
  assert.equal(applyGovernanceScopeDecision(activation, { activate: true, planSha256: activation.planSha256 }).state, "active");
  // The actual installer and preflight readiness API run against this
  // disposable Git repository; missing mandatory hooks are separate from the
  // source-identity condition under test.
  installMandatoryHooks(repo.sourceRoot);
  const marketplaceRoot = join(repo.base, "marketplace");
  const marketplacePluginRoot = join(marketplaceRoot, "plugins", "pipeline-core");
  cpSync(repo.sourcePluginRoot, marketplacePluginRoot, { recursive: true });
  const pluginList = () => JSON.stringify({ installed: [{
    pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
    version: "1.2.3-test.1", installed: true, enabled: true,
    source: { source: "local", path: marketplacePluginRoot },
    marketplaceSource: { sourceType: "local", source: marketplaceRoot },
  }], available: [] });
  const scriptUrl = pathToFileURL(join(repo.installedPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href;
  const inspect = (verifyLocalInstalledPluginReceiptFn) => observePipelineStartPreflight({
    env: {}, pluginList, scriptUrl, cwd: repo.sourceRoot,
    read: () => JSON.stringify({ version: "1.2.3-test.1" }),
    verifyLocalInstalledPluginReceiptFn,
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  const direct = inspect(() => { throw new Error("exact registry/cache binding must not consume a receipt"); });
  assert.equal(direct.status, "ready", JSON.stringify(direct));
  assert.equal(direct.mandatoryHookReadiness.status, "ready", JSON.stringify(direct.mandatoryHookReadiness));
  assert.deepEqual(direct.mandatoryHookReadiness.required.map(({ id, status }) => ({ id, status })), [
    { id: "pre-commit-hook", status: "current" },
    { id: "commit-msg-hook", status: "current" },
  ]);
  assert.equal(direct.installedPluginAttestation.status, "not-required");

  writeFileSync(join(repo.installedPluginRoot, "unexpected-cache-drift.mjs"), "export const drift = true;\n");
  const divergent = inspect(() => ({
    schema: "pipeline.installed-plugin-attestation-verification.v1",
    status: "unavailable",
    reasonCodes: ["IPA-HOST-LOCATOR-UNAVAILABLE"],
  }));
  assert.equal(divergent.status, "plugin-attestation-required", JSON.stringify(divergent));
  assert.ok(divergent.installedPluginAttestation.reasonCodes.includes("IPA-HOST-LOCATOR-UNAVAILABLE"));

  const claudeRepo = fixture("claude"); t.after(claudeRepo.cleanup);
  const claudeActivation = planGovernanceScopeDecision({ rootDir: claudeRepo.sourceRoot, decision: "enroll", by: "Installed plugin preflight fixture" });
  assert.equal(applyGovernanceScopeDecision(claudeActivation, { activate: true, planSha256: claudeActivation.planSha256 }).state, "active");
  installMandatoryHooks(claudeRepo.sourceRoot);
  // NVA-B8-10: Claude may load directly from the one registered directory
  // marketplace. That is not a source-to-copy installation: the registry's
  // physical marketplace plugin root and the loaded plugin root are the same
  // directory, so demanding a separate receipt would be impossible and wrong.
  const claudeDirectMarketplace = join(claudeRepo.base, "direct-marketplace");
  const claudeDirectPluginRoot = join(claudeDirectMarketplace, "plugins", "pipeline-core");
  cpSync(claudeRepo.sourcePluginRoot, claudeDirectPluginRoot, { recursive: true });
  const claudeDirectList = () => JSON.stringify([{
    id: "pipeline-core@agent-pipeline-local", version: "1.2.3-test.1", enabled: true,
    scope: "user", installPath: claudeDirectPluginRoot,
  }]);
  const claudeDirectMarketplaces = () => JSON.stringify({
    "agent-pipeline-local": { source: { source: "directory", path: claudeDirectMarketplace } },
  });
  const claudeDirect = observePipelineStartPreflight({
    env: { CLAUDECODE: "1" }, pluginList: claudeDirectList, knownMarketplaces: claudeDirectMarketplaces,
    scriptUrl: pathToFileURL(join(claudeDirectPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href,
    cwd: claudeRepo.sourceRoot, read: () => JSON.stringify({ version: "1.2.3-test.1" }),
    verifyLocalInstalledPluginReceiptFn: () => { throw new Error("direct directory must not consume a receipt"); },
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  assert.equal(claudeDirect.status, "ready", JSON.stringify(claudeDirect));
  assert.equal(claudeDirect.installedPluginAttestation.status, "not-required");

  const claudeDirectWithoutInstallPath = observePipelineStartPreflight({
    env: { CLAUDECODE: "1" },
    pluginList: () => JSON.stringify([{
      id: "pipeline-core@agent-pipeline-local", version: "1.2.3-test.1", enabled: true, scope: "user",
    }]),
    knownMarketplaces: claudeDirectMarketplaces,
    scriptUrl: pathToFileURL(join(claudeDirectPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href,
    cwd: claudeRepo.sourceRoot, read: () => JSON.stringify({ version: "1.2.3-test.1" }),
    verifyLocalInstalledPluginReceiptFn: () => { throw new Error("direct directory must not consume a receipt"); },
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  assert.equal(claudeDirectWithoutInstallPath.status, "ready", JSON.stringify(claudeDirectWithoutInstallPath));
  assert.equal(claudeDirectWithoutInstallPath.installedPluginAttestation.status, "not-required");

  // Windows Claude retains a cache path in installPath even when its current
  // process executes directly from the directory marketplace. The observed
  // script root and exact directory registration prove the direct topology;
  // the stale cache metadata must not turn that into an unreachable receipt
  // repair path.
  const claudeDirectWithCacheMetadata = observePipelineStartPreflight({
    env: { CLAUDECODE: "1" },
    pluginList: () => JSON.stringify([{
      id: "pipeline-core@agent-pipeline-local", version: "1.2.3-test.1", enabled: true,
      scope: "user", installPath: claudeRepo.installedPluginRoot,
    }]),
    knownMarketplaces: claudeDirectMarketplaces,
    scriptUrl: pathToFileURL(join(claudeDirectPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href,
    cwd: claudeRepo.sourceRoot, read: () => JSON.stringify({ version: "1.2.3-test.1" }),
    verifyLocalInstalledPluginReceiptFn: () => { throw new Error("direct directory must not consume a receipt"); },
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  assert.equal(claudeDirectWithCacheMetadata.status, "ready", JSON.stringify(claudeDirectWithCacheMetadata));
  assert.equal(claudeDirectWithCacheMetadata.installedPluginAttestation.status, "not-required");

  const claudeMarketplace = join(claudeRepo.base, "gitless-marketplace");
  cpSync(claudeRepo.sourcePluginRoot, join(claudeMarketplace, "plugins", "pipeline-core"), { recursive: true });
  assert.equal(existsSync(join(claudeMarketplace, ".git")), false);
  const claudeList = () => JSON.stringify([{
    id: "pipeline-core@agent-pipeline-local", version: "1.2.3-test.1", enabled: true,
    scope: "user", installPath: claudeRepo.installedPluginRoot,
  }]);
  const knownMarketplaces = () => JSON.stringify({
    "agent-pipeline-local": { source: { source: "directory", path: claudeMarketplace } },
  });
  const claudeInspect = () => observePipelineStartPreflight({
    env: { CLAUDECODE: "1" }, pluginList: claudeList, knownMarketplaces,
    scriptUrl: pathToFileURL(join(claudeRepo.installedPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href,
    cwd: claudeRepo.sourceRoot, read: () => JSON.stringify({ version: "1.2.3-test.1" }),
    verifyLocalInstalledPluginReceiptFn: (input) => verifyLocalDevelopmentInstalledPluginReceipt(input, { receiptDirectory: claudeRepo.receiptDirectory }),
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  const claudeBefore = claudeInspect();
  assert.equal(claudeBefore.status, "plugin-attestation-required", JSON.stringify(claudeBefore));
  assert.equal(claudeBefore.nextAction, null, "a gitless marketplace copy cannot reconstruct its clean Git source");
  assert.equal(writeClaudeRegistryInstalledPluginReceipt({
    provider: "claude", plugin: claudeRepo.input.plugin, installedPluginRoot: claudeRepo.installedPluginRoot,
  }, { receiptDirectory: claudeRepo.receiptDirectory, readPluginList: claudeList, readKnownMarketplaces: knownMarketplaces }).reason, "IPA-HOST-SOURCE-REQUIRED");
  const gitlessMarketplacePluginRoot = join(claudeMarketplace, "plugins", "pipeline-core");
  assert.equal(writeClaudeRegistryInstalledPluginReceipt({
    provider: "claude", plugin: claudeRepo.input.plugin,
    sourcePluginRoot: gitlessMarketplacePluginRoot, installedPluginRoot: claudeRepo.installedPluginRoot,
  }, { receiptDirectory: claudeRepo.receiptDirectory, readPluginList: claudeList, readKnownMarketplaces: knownMarketplaces }).status, "rejected");
  assert.equal(writeClaudeRegistryInstalledPluginReceipt({
    provider: "claude", plugin: claudeRepo.input.plugin,
    sourcePluginRoot: claudeRepo.sourcePluginRoot, installedPluginRoot: claudeRepo.installedPluginRoot,
  }, { receiptDirectory: claudeRepo.receiptDirectory, readPluginList: claudeList, readKnownMarketplaces: knownMarketplaces }).status, "written");
  assert.equal(claudeInspect().status, "ready");

  const agyRepo = fixture("antigravity"); t.after(agyRepo.cleanup);
  const agyWorkspaceRegistryPath = join(agyRepo.antigravityWorkspaceRoot, ".agents", "plugins.json");
  const agyGlobalRegistryPath = join(agyRepo.antigravityConfigRoot, "config", "plugins.json");
  const agyImportManifestPath = join(agyRepo.antigravityConfigRoot, "config", "import_manifest.json");
  writeFileSync(agyWorkspaceRegistryPath, `${JSON.stringify({ entries: [{ path: agyRepo.installedPluginRoot }] })}\n`);
  writeFileSync(agyImportManifestPath, `${JSON.stringify({ imports: [{ name: "agent-pipeline-core", source: agyRepo.installedPluginRoot }] })}\n`);
  git(agyRepo.antigravityWorkspaceRoot, ["init", "--initial-branch=feature/fixture"]);
  git(agyRepo.antigravityWorkspaceRoot, ["add", "."]);
  git(agyRepo.antigravityWorkspaceRoot, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "fixture"]);
  installMandatoryHooks(agyRepo.antigravityWorkspaceRoot);
  const agyManifestRead = (path) => {
    const value = String(path).replaceAll("\\", "/");
    if (value.endsWith("/plugin.json") && !value.includes("/.codex-plugin/")) {
      return JSON.stringify({ version: "1.2.3-test.1" });
    }
    if (value.endsWith("/.codex-plugin/plugin.json")) {
      return JSON.stringify({ version: "9.9.9+wrong-codex-manifest" });
    }
    throw new Error(`unexpected Antigravity manifest path: ${path}`);
  };
  const agyInspect = (observeTopology) => observePipelineStartPreflight({
    env: { ANTIGRAVITY_AGENT: "1" }, pluginList: () => JSON.stringify({}),
    observeGovernanceScopeFn: ({ rootDir }) => ({ schema: "pipeline.governance-scope.v1", state: "active", root: rootDir, scopeKey: "a".repeat(64), repositoryKind: "git", provenance: { kind: "isolated-unit-capability", refs: [] }, diagnostics: [], requiresEnforcement: true, hintAllowed: false }),
    scriptUrl: pathToFileURL(join(agyRepo.installedPluginRoot, "scripts", "pipeline-start-preflight.mjs")).href,
    cwd: agyRepo.antigravityWorkspaceRoot, antigravityConfigRoot: agyRepo.antigravityConfigRoot, read: agyManifestRead,
    ...(observeTopology ? { observeAntigravityLoadedTopologyFn: observeTopology } : {}),
    verifyLocalInstalledPluginReceiptFn: (input) => verifyLocalDevelopmentInstalledPluginReceipt(input, { receiptDirectory: agyRepo.receiptDirectory }),
    observeAntigravityHardEnforcementFn: () => ({ observed: true }),
    observePrePushHookInstallationFn: () => ({ state: "repository-unresolved" }),
    observeUnseenPushToRemoteFn: () => ({ state: "repository-unresolved" }),
    requireProjectOnboardingReadyFn: () => undefined,
  });
  const agyDirect = agyInspect();
  assert.equal(agyDirect.status, "ready", JSON.stringify(agyDirect));
  assert.equal(agyDirect.installedPluginAttestation.status, "not-required");
  assert.notEqual(agyDirect.nextAction?.kind, "host-postinstall", "an exact Antigravity registry root needs no host receipt repair");

  // The installed copy is deliberately not the same root as the isolated
  // topology observed below. The real topology observer therefore returns a
  // current registration for a different gitless loaded root; preflight must
  // refuse to bind that registration to the installed copy without proposing
  // a writer. The three registry variants are also exercised against the real
  // physical root resolver below.
  const topologyPluginRoot = join(agyRepo.base, "topology", "direct-plugin");
  const topologyConfigRoot = join(agyRepo.base, "topology-config");
  const topologyWorkspaceRoot = join(agyRepo.base, "topology-workspace");
  mkdirSync(join(agyRepo.base, "topology"), { recursive: true });
  cpSync(agyRepo.installedPluginRoot, topologyPluginRoot, { recursive: true });
  mkdirSync(topologyConfigRoot, { recursive: true });
  mkdirSync(join(topologyWorkspaceRoot, ".agents"), { recursive: true });
  writeFileSync(join(topologyWorkspaceRoot, ".agents", "plugins.json"), `${JSON.stringify({ entries: [{ path: topologyPluginRoot }] })}\n`);
  const observeOtherCurrentTopology = () => observeAntigravityLoadedTopologyWithWiring({
    loadedPluginRoot: topologyPluginRoot,
    configRoot: topologyConfigRoot,
    workspaceRoot: topologyWorkspaceRoot,
  });
  const registryCases = [
    { name: "no physical registry", entries: [] },
    { name: "conflicting duplicate roots", entries: [agyRepo.installedPluginRoot, agyRepo.sourcePluginRoot] },
    { name: "unavailable external root", entries: [join(agyRepo.base, "other")] },
  ];
  for (const registryCase of registryCases) {
    rmSync(agyWorkspaceRegistryPath, { force: true });
    rmSync(agyGlobalRegistryPath, { force: true });
    if (registryCase.entries.length > 0) {
      writeFileSync(agyGlobalRegistryPath, `${JSON.stringify({ entries: registryCase.entries.map((path) => ({ path })) })}\n`);
    }
    assert.equal(resolveAntigravityRegistryInstalledRoot({
      installedPluginRoot: agyRepo.installedPluginRoot,
      configRoot: agyRepo.antigravityConfigRoot,
      workspaceRoot: agyRepo.antigravityWorkspaceRoot,
    }), null, `${registryCase.name} must not resolve a registered install root`);
    const refused = agyInspect(observeOtherCurrentTopology);
    assert.equal(refused.status, "plugin-attestation-required", JSON.stringify(refused));
    assert.equal(refused.nextAction, null);
    assert.equal(refused.installedPluginAttestation.reasonCodes[0], "IPA-HOST-REGISTRY-BINDING-UNAVAILABLE");
  }

  const rootEntrypoint = readFileSync(new URL("../../../install-agy.mjs", import.meta.url), "utf8");
  assert.match(rootEntrypoint, /\.\/plugins\/pipeline-core\/install-agy\.mjs/u);
  assert.match(rootEntrypoint, /runInteractiveInstaller\(\)/u);
  const shippedEntrypoint = readFileSync(new URL("../install-agy.mjs", import.meta.url), "utf8");
  assert.match(shippedEntrypoint, new RegExp(String.raw`if \(isDirectInvocation\(import\.meta\.url\)\) \{[\s\S]*?runInteractiveInstaller\(\);`, "u"));
});

function bootstrapInput(repo) {
  return { provider: "codex", plugin: repo.input.plugin, installedPluginRoot: repo.installedPluginRoot, registrySourcePluginRoot: repo.sourcePluginRoot, protectedPaths: repo.protectedPaths };
}

check("the real host keeps owner-only mode gates on POSIX and, on native Windows, verifies while a hard-linked receipt stays refused", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  const written = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory });
  assert.equal(written.status, "written", JSON.stringify(written));
  const receiptPath = join(repo.receiptDirectory, readdirSync(repo.receiptDirectory).find((name) => !name.endsWith(".source.json")));
  const verifyStore = () => verifyLocalDevelopmentInstalledPluginReceipt(bootstrapInput(repo), {
    receiptDirectory: repo.receiptDirectory, observe: (observation) => observePublicCoreIdentity(observation),
  });
  assert.equal(verifyStore().status, "verified");
  if (process.platform !== "win32") {
    chmodSync(receiptPath, 0o666);
    assert.notEqual(verifyStore().status, "verified", "a group/world-writable receipt is refused");
    chmodSync(receiptPath, 0o600);
    assert.equal(verifyStore().status, "verified");
    chmodSync(repo.receiptDirectory, 0o777);
    assert.notEqual(verifyStore().status, "verified", "a widened store directory is refused");
    assert.notEqual(writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory }).status, "written");
    chmodSync(repo.receiptDirectory, 0o700);
  } else {
    const again = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory });
    assert.equal(again.status, "written", JSON.stringify(again));
    assert.equal(verifyStore().status, "verified");
  }
  const alias = join(repo.base, "receipt-alias.json");
  linkSync(receiptPath, alias);
  assert.notEqual(verifyStore().status, "verified", "a hard-linked receipt is refused on every platform");
});

check("the platform seam drives the win32 branch on every host: win32 writes and verifies into a widened store, linux refuses", (t) => {
  const repo = fixture(); t.after(repo.cleanup);
  mkdirSync(repo.receiptDirectory, { recursive: true, mode: 0o777 });
  chmodSync(repo.receiptDirectory, 0o777);
  const written = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory, platform: "win32" });
  assert.equal(written.status, "written", JSON.stringify(written));
  const verifyAs = (platform) => verifyLocalDevelopmentInstalledPluginReceipt(bootstrapInput(repo), {
    receiptDirectory: repo.receiptDirectory, observe: (observation) => observePublicCoreIdentity(observation), platform,
  });
  assert.equal(verifyAs("win32").status, "verified");
  assert.notEqual(verifyAs("linux").status, "verified", "linux semantics refuse the widened store");
  const refused = writeLocalDevelopmentInstalledPluginReceipt(repo.input, { receiptDirectory: repo.receiptDirectory, platform: "linux" });
  assert.notEqual(refused.status, "written", JSON.stringify(refused));
});

// --- C67B TA2B (AC-175, ADR-0125 amendment 2026-11-27): the Codex install step writes a Pipeline-owned user-layer rules file. ---
const RULES_ROOT = "/fixture/plugins/pipeline-core";
const rulesScript = (name, root = RULES_ROOT) => join(root, "scripts", name);
const tokens = (...parts) => `[${parts.map((part) => JSON.stringify(part)).join(", ")}]`;
// The closed list of read-only verbs and, per entry, the justification text and the writing call of the same script (or a sibling) that must stay a not_match.
const RULES_TABLE = [
  ["pipeline-start-preflight.mjs", null, "pipeline-start-preflight.mjs reports start readiness and writes only its own bootstrap readback and housekeeping records, never State, a signature, a commit or a push", "pipeline-state.mjs", "approve-push"],
  ["pipeline-state.mjs", "inspect", "pipeline-state.mjs inspect reads and prints the project state and writes nothing", "pipeline-state.mjs", "approve-push"],
  ["pipeline-state.mjs", "feature-package-inspect", "pipeline-state.mjs feature-package-inspect lists and validates feature packages and writes nothing", "pipeline-state.mjs", "feature-package-apply"],
  ["pipeline-state.mjs", "feature-package-status", "pipeline-state.mjs feature-package-status validates one feature package manifest and writes nothing", "pipeline-state.mjs", "feature-package-apply"],
  ["resume-hint.mjs", "inspect", "resume-hint.mjs inspect reads the resume hint and the answered intake values and writes nothing", "resume-hint.mjs", "capture"],
  ["wait-host-commit.mjs", null, "wait-host-commit.mjs waits for a background Goldfish host commit by reading private records and changes nothing", "goldfish-host-commit-recover.mjs", "apply"],
  ["dispatch-briefing.mjs", "probe", "dispatch-briefing.mjs probe checks dispatch readiness and writes nothing", "dispatch-briefing.mjs", "build"],
  ["session-authority-repair.mjs", "inspect", "session-authority-repair.mjs inspect reads the session authority registry and writes nothing", "session-authority-repair.mjs", "heal"],
  ["session-authority-repair.mjs", "inspect-aside", "session-authority-repair.mjs inspect-aside lists one retained registry directory and writes nothing", "session-authority-repair.mjs", "move-aside"],
];
const RULES_HEADER = [
  "# agent-pipeline.rules: generated by the Agent-Pipeline install step, owned by the Pipeline.",
  "# The Codex install step (installed-plugin-attestation-host.mjs write-local-from-codex-registry)",
  "# rewrites this file at every Codex install, so a hand edit is lost; remove the file to withdraw it.",
  "# It admits a closed list of read-only Pipeline script verbs without escalation. Every pattern",
  "# ends at the verb, so a verb that writes state, signs, commits or pushes is never admitted.",
  "# Format source 1 (official, experimental): https://developers.openai.com/codex/rules",
  "# Format source 2 (version-pinned): https://github.com/openai/codex/blob/rust-v0.107.0/codex-rs/execpolicy/README.md",
].join("\n");
function expectedRule(interpreter, [script, verb, why, notScript, notVerb], root) {
  const pattern = [interpreter, rulesScript(script, root), ...(verb === null ? [] : [verb])];
  return [
    "prefix_rule(",
    `    pattern = ${tokens(...pattern)},`,
    '    decision = "allow",',
    `    justification = ${JSON.stringify(why)},`,
    `    match = [${tokens(...pattern)}],`,
    `    not_match = [${tokens(interpreter, rulesScript(notScript, root), notVerb)}],`,
    ")",
  ].join("\n");
}
const expectedRulesText = (interpreters, root = RULES_ROOT) => `${RULES_HEADER}\n\n${interpreters.flatMap((interpreter) => RULES_TABLE.map((row) => expectedRule(interpreter, row, root))).join("\n\n")}\n`;

check("the Codex rules generator is pure and emits exact bytes: header with both format sources, then one prefix_rule per closed read-only verb", () => {
  const text = host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: ["node"] });
  assert.equal(text, expectedRulesText(["node"]));
  assert.equal(host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: ["node"] }), text, "same input, same bytes");
  // One rule per verb for each interpreter spelling, and the default is the verified spelling `node` only.
  assert.equal(host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT }), text);
  assert.equal(host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: ["node", "/fixture/bin/node"] }), expectedRulesText(["node", "/fixture/bin/node"]));
  assert.ok(text.endsWith(")\n"));
  // A root with a space, a quote and a backslash stays one JSON-quoted token, never a split or an injection.
  const odd = "/fixture/a b\"c\\d/pipeline-core";
  assert.equal(host.codexReadOnlyRulesText({ installedPluginRoot: odd, interpreters: ["node"] }), expectedRulesText(["node"], odd));
  for (const bad of [undefined, "", "relative/root", "/fixture/line\nbreak", "/fixture/nul\0byte"]) {
    assert.throws(() => host.codexReadOnlyRulesText({ installedPluginRoot: bad }), TypeError, `root ${JSON.stringify(bad)}`);
  }
  for (const bad of [[], [""], ["no\nline"], "node", [1]]) {
    assert.throws(() => host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: bad }), TypeError, `interpreters ${JSON.stringify(bad)}`);
  }
});

check("the Codex rules list is closed: every read-only verb is a pattern, no writing verb is a pattern, each writing verb is a not_match", () => {
  const text = host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: ["node"] });
  const rules = text.split("prefix_rule(\n").slice(1);
  assert.equal(rules.length, RULES_TABLE.length);
  const patterns = rules.map((block) => JSON.parse(/^ {4}pattern = (\[.*\]),$/mu.exec(block)[1]));
  const notMatches = rules.map((block) => JSON.parse(/^ {4}not_match = \[(\[.*\])\],$/mu.exec(block)[1]));
  for (const row of RULES_TABLE) {
    const want = ["node", rulesScript(row[0]), ...(row[1] === null ? [] : [row[1]])];
    assert.ok(patterns.some((pattern) => JSON.stringify(pattern) === JSON.stringify(want)), `read-only verb present: ${want.slice(1).join(" ")}`);
  }
  // Writing verbs of the scripts above (and the host writer itself) never end a pattern, and each is the not_match of the rule for its script.
  const writing = ["approve-push", "approve-plan", "set-phase", "set-feature", "close-feature", "submit-plan", "update-public-handover", "feature-package-apply", "feature-package-plan", "capture", "discard", "consume", "build", "heal", "move-aside", "release-lock", "take-over", "retire-orphan", "write-local-from-codex-registry", "apply", "plan"];
  for (const pattern of patterns) {
    assert.equal(writing.includes(pattern[pattern.length - 1]), false, `pattern ends at a writing verb: ${pattern.join(" ")}`);
    assert.equal(pattern.length <= 3, true, "a pattern is interpreter, script and at most one verb");
  }
  for (const row of RULES_TABLE) {
    assert.ok(notMatches.some((example) => example[1] === rulesScript(row[3]) && example[2] === row[4]), `not_match carries ${row[3]} ${row[4]}`);
  }
  for (const [index, row] of RULES_TABLE.entries()) {
    assert.equal(notMatches[index][2] === (row[1] ?? ""), false, "a not_match never repeats its own pattern verb");
  }
  assert.equal(rules.every((block) => block.includes('    decision = "allow",\n')), true);
  assert.equal(/decision = "(prompt|forbidden)"/u.test(text), false);
});

function rulesFixture() {
  const base = mkdtempSync(join(tmpdir(), "ipa-rules-"));
  const rulesDirectory = join(base, "codex-home", "rules");
  return { base, rulesDirectory, rulesFile: join(rulesDirectory, "agent-pipeline.rules"), cleanup: () => rmSync(base, { recursive: true, force: true }) };
}

check("the Codex rules writer creates the directory, writes exactly one file atomically, rewrites it for a new root and leaves every foreign file byte-unchanged", (t) => {
  const f = rulesFixture(); t.after(f.cleanup);
  const first = host.writeCodexUserRulesFile({ installedPluginRoot: RULES_ROOT, rulesDirectory: f.rulesDirectory });
  assert.deepEqual(first, { status: "written", reason: "IPA-HOST-RULES-WRITTEN" });
  assert.deepEqual(readdirSync(f.rulesDirectory), ["agent-pipeline.rules"], "no temp file and nothing else");
  assert.equal(readFileSync(f.rulesFile, "utf8"), host.codexReadOnlyRulesText({ installedPluginRoot: RULES_ROOT, interpreters: ["node"] }));
  const foreign = join(f.rulesDirectory, "default.rules");
  const foreignBytes = Buffer.from('# the user\'s own rules\nprefix_rule(pattern = ["ls"], decision = "allow")\n', "utf8");
  writeFileSync(foreign, foreignBytes);
  const otherRoot = "/fixture/other/pipeline-core";
  const second = host.writeCodexUserRulesFile({ installedPluginRoot: otherRoot, rulesDirectory: f.rulesDirectory });
  assert.equal(second.status, "written", JSON.stringify(second));
  assert.equal(readFileSync(f.rulesFile, "utf8"), host.codexReadOnlyRulesText({ installedPluginRoot: otherRoot, interpreters: ["node"] }), "the second call rewrites the file for the new root");
  assert.equal(readFileSync(f.rulesFile, "utf8").includes(RULES_ROOT), false);
  assert.deepEqual(readdirSync(f.rulesDirectory).sort(), ["agent-pipeline.rules", "default.rules"]);
  assert.deepEqual(readFileSync(foreign), foreignBytes, "a foreign rules file is never read, changed or deleted");
});

check("the Codex rules writer fails with a path-free code, never throws, leaves no temp file and never touches a foreign file", (t) => {
  const f = rulesFixture(); t.after(f.cleanup);
  mkdirSync(f.rulesFile, { recursive: true }); // the rules file path is an existing directory
  const foreign = join(f.rulesDirectory, "default.rules");
  writeFileSync(foreign, "# foreign\n");
  const blocked = host.writeCodexUserRulesFile({ installedPluginRoot: RULES_ROOT, rulesDirectory: f.rulesDirectory });
  assert.deepEqual(blocked, { status: "failed", reason: "IPA-HOST-RULES-WRITE" });
  assert.deepEqual(readdirSync(f.rulesDirectory).sort(), ["agent-pipeline.rules", "default.rules"], "the failed write left no temp file");
  assert.equal(readFileSync(foreign, "utf8"), "# foreign\n");
  assert.equal(JSON.stringify(blocked).includes(f.base), false, "the outcome carries no path");
  // The directory itself cannot be created (its parent is a file).
  const parentFile = join(f.base, "a-file"); writeFileSync(parentFile, "x");
  assert.deepEqual(host.writeCodexUserRulesFile({ installedPluginRoot: RULES_ROOT, rulesDirectory: join(parentFile, "rules") }), { status: "failed", reason: "IPA-HOST-RULES-WRITE" });
  // The writer never derives a home itself: a missing or relative directory, or a bad root, is refused as input.
  for (const input of [{ installedPluginRoot: RULES_ROOT }, { installedPluginRoot: RULES_ROOT, rulesDirectory: "relative/rules" }, { installedPluginRoot: "relative", rulesDirectory: f.rulesDirectory }, {}]) {
    assert.deepEqual(host.writeCodexUserRulesFile(input), { status: "failed", reason: "IPA-HOST-RULES-INPUT" }, JSON.stringify(input));
  }
});

// The CLI cases spawn the real script with a fake `codex` on PATH that prints a fixture registry (no production seam), a temporary CODEX_HOME and a temporary home: never the real home.
function spawnHostCli(repo, { registry, env: envOverride = {}, args = [] }) {
  const bin = join(repo.base, "fake-bin"); mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "codex"), `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify(registry))});\n`, { mode: 0o755 });
  const home = join(repo.base, "home"); mkdirSync(home, { recursive: true });
  const env = { PATH: `${bin}${delimiter}${process.env.PATH}`, HOME: home, USERPROFILE: home, ...envOverride };
  const script = fileURLToPath(new URL("./installed-plugin-attestation-host.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "write-local-from-codex-registry", "--version", repo.input.plugin.version, "--installed-plugin-root", repo.installedPluginRoot, ...args], { encoding: "utf8", env, timeout: 60_000 });
  return { result, home };
}
const registryOf = (repo) => ({ installed: [{
  pluginId: "pipeline-core@agent-pipeline-local", name: "pipeline-core", marketplaceName: "agent-pipeline-local",
  version: repo.input.plugin.version, installed: true, enabled: true,
  source: { source: "local", path: repo.sourcePluginRoot },
  marketplaceSource: { sourceType: "local", source: dirname(dirname(repo.sourcePluginRoot)) },
}], available: [] });

check("the Codex install CLI writes the rules file under CODEX_HOME or the OS home after the receipt, reports one stderr line, and keeps stdout JSON and the exit code", (t) => {
  if (process.platform === "win32") return; // the fake `codex` is an executable script; the Windows spelling of the spawn is not covered here
  const repo = fixture("codex"); t.after(repo.cleanup);
  const codexHome = join(repo.base, "codex-home");
  const ok = spawnHostCli(repo, { registry: registryOf(repo), env: { CODEX_HOME: codexHome } });
  assert.equal(ok.result.status, 0, ok.result.stderr);
  assert.equal(Object.keys(JSON.parse(ok.result.stdout)).some((key) => /rules/iu.test(key)), false, "the closed result object gained no key");
  assert.equal(JSON.parse(ok.result.stdout).status, "written");
  assert.equal(JSON.parse(ok.result.stdout).schema, HOST_RESULT_SCHEMA);
  assert.equal(ok.result.stdout.trim().split("\n").length, 1);
  assert.equal(ok.result.stderr, "installed-plugin-attestation-host: codex rules written\n");
  const rulesFile = join(codexHome, "rules", "agent-pipeline.rules");
  assert.ok(readFileSync(rulesFile, "utf8").includes(JSON.stringify(rulesScript("pipeline-state.mjs", repo.installedPluginRoot))), "the installed plugin root is in the patterns");
  assert.deepEqual(readdirSync(join(codexHome, "rules")), ["agent-pipeline.rules"]);
  assert.equal(existsSync(join(ok.home, ".codex")), false, "CODEX_HOME wins: the OS home is untouched");
  // Unset or empty CODEX_HOME falls back to <os home>/.codex/rules.
  for (const codexHomeValue of [undefined, ""]) {
    const again = spawnHostCli(repo, { registry: registryOf(repo), env: codexHomeValue === undefined ? {} : { CODEX_HOME: codexHomeValue } });
    assert.equal(again.result.status, 0, again.result.stderr);
    assert.equal(again.result.stderr, "installed-plugin-attestation-host: codex rules written\n");
    assert.ok(existsSync(join(again.home, ".codex", "rules", "agent-pipeline.rules")));
    rmSync(join(again.home, ".codex"), { recursive: true, force: true });
  }
});

check("a rules failure never fails the receipt, and a rejected receipt writes no rules file", (t) => {
  if (process.platform === "win32") return;
  const repo = fixture("codex"); t.after(repo.cleanup);
  const codexHome = join(repo.base, "codex-home"); mkdirSync(codexHome, { recursive: true });
  writeFileSync(join(codexHome, "rules"), "a file where the rules directory should be");
  const blocked = spawnHostCli(repo, { registry: registryOf(repo), env: { CODEX_HOME: codexHome } });
  assert.equal(blocked.result.status, 0, "the receipt result decides the exit code");
  assert.equal(JSON.parse(blocked.result.stdout).status, "written");
  assert.equal(blocked.result.stderr, "installed-plugin-attestation-host: codex rules not written: IPA-HOST-RULES-WRITE\n");
  assert.equal(readFileSync(join(codexHome, "rules"), "utf8"), "a file where the rules directory should be");
  const freshHome = join(repo.base, "fresh-home");
  const rejected = spawnHostCli(repo, { registry: { installed: [], available: [] }, env: { CODEX_HOME: freshHome } });
  assert.equal(rejected.result.status, 2);
  assert.equal(JSON.parse(rejected.result.stdout).status, "rejected");
  assert.equal(rejected.result.stderr, "", "no rules line when the receipt was not written");
  assert.equal(existsSync(join(freshHome, "rules")), false);
});

check("CLD18-6: writeAtomic sets 0600 via fchmod before rename, readAuthorityFile retries transient IPA-HOST-RECEIPT-CHANGED up to 2 times, and readInstalledPluginList uses 15s timeout with 1 retry", async (t) => {
  const core = await import("../lib/installed-plugin-attestation-host-core.mjs");
  const { readInstalledPluginList } = await import("../lib/pipeline-start-preflight-plugin-core.mjs");
  const dir = mkdtempSync(join(tmpdir(), "ipa-cld18-6-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(typeof core.writeAtomic, "function", "writeAtomic is exported");
  assert.equal(typeof core.readAuthorityFile, "function", "readAuthorityFile is exported");

  const written = core.writeAtomic(dir, "receipt.json", Buffer.from("{\"ok\":true}\n"));
  if (process.platform !== "win32") {
    const { statSync } = await import("node:fs");
    assert.equal(statSync(written).mode & 0o777, 0o600);
  }
  const coreSource = readFileSync(new URL("../lib/installed-plugin-attestation-host-core.mjs", import.meta.url), "utf8");
  assert.match(coreSource, /fchmodSync\(fd,\s*0o600\)/u);
  assert.doesNotMatch(coreSource, /chmodSync\(target/u);

  // Transient IPA-HOST-RECEIPT-CHANGED succeeds on retry (up to 2 retries / 3 attempts).
  let attempts = 0;
  const recovered = core.readAuthorityFile(written, process.platform, {
    readOnce(path, platform) {
      attempts += 1;
      if (attempts < 3) throw new Error("IPA-HOST-RECEIPT-CHANGED");
      return core.readAuthorityFile(path, platform);
    },
  });
  assert.equal(attempts, 3);
  assert.equal(Buffer.from(recovered.receiptBytes).toString("utf8"), "{\"ok\":true}\n");

  // 3 consecutive IPA-HOST-RECEIPT-CHANGED errors exhaust retries and throw.
  let exhaustedAttempts = 0;
  assert.throws(() => core.readAuthorityFile(written, process.platform, {
    readOnce() {
      exhaustedAttempts += 1;
      throw new Error("IPA-HOST-RECEIPT-CHANGED");
    },
  }), /IPA-HOST-RECEIPT-CHANGED/u);
  assert.equal(exhaustedAttempts, 3);

  // Other errors throw immediately on the 1st attempt without retry.
  for (const code of ["IPA-HOST-RECEIPT-UNSAFE", "ENOENT"]) {
    let calls = 0;
    assert.throws(() => core.readAuthorityFile(written, process.platform, {
      readOnce() {
        calls += 1;
        throw new Error(code);
      },
    }), new RegExp(code, "u"));
    assert.equal(calls, 1, `${code} must not retry`);
  }
  if (process.platform !== "win32") {
    chmodSync(written, 0o666);
    assert.throws(() => core.readAuthorityFile(written, "linux"), /IPA-HOST-RECEIPT-UNSAFE/u);
    chmodSync(written, 0o600);
  }

  // readInstalledPluginList uses 15_000 ms timeout and retries once on failure.
  const spawnCalls = [];
  const retried = readInstalledPluginList("claude", {
    spawnSyncFn(exe, args, opts) {
      spawnCalls.push({ exe, args, timeout: opts.timeout });
      return spawnCalls.length === 1
        ? { status: 1, stdout: null }
        : { status: 0, stdout: "[]" };
    },
  });
  assert.equal(retried, "[]");
  assert.equal(spawnCalls.length, 2);
  assert.equal(spawnCalls[0].exe, "claude");
  assert.equal(spawnCalls[0].timeout, 15_000);
  assert.equal(spawnCalls[1].timeout, 15_000);

  let failCalls = 0;
  const failed = readInstalledPluginList("claude", {
    spawnSyncFn() {
      failCalls += 1;
      return { status: 1, stdout: "err" };
    },
  });
  assert.equal(failed, null);
  assert.equal(failCalls, 2);
});

assert.equal(cases.length, 18, "the complete installed-plugin-attestation host corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
