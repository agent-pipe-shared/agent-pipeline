#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/** Host-side post-install receipt writer and read-only receipt adapter. The implementation lives in ../lib/installed-plugin-attestation-host-core.mjs; this script keeps the command line and re-exports its names. */
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { writeLocalDevelopmentInstalledPluginReceipt, writeClaudeRegistryInstalledPluginReceipt, writeCodexRegistryInstalledPluginReceipt, writeCodexUserRulesFile } from "../lib/installed-plugin-attestation-host-core.mjs";
export { codexReadOnlyRulesText, writeCodexUserRulesFile, HOST_RESULT_SCHEMA, INSTALLED_PLUGIN_ATTESTATION_SETUP_BOUNDARY, INSTALLED_PLUGIN_PROTECTED_PATHS_BY_PROVIDER, DEFAULT_INSTALLED_PLUGIN_PROTECTED_PATHS, readExternalInstalledPluginReceipt, verifyLocalDevelopmentInstalledPluginReceipt, resolveCodexRegistrySource, resolveClaudeRegistryBinding, resolveAntigravityRegistryInstalledRoot, writeCodexRegistryInstalledPluginReceipt, installedPluginAttestationSetupCommand, readInstalledPluginAttestationSetup, writeClaudeRegistryInstalledPluginReceipt, writeLocalDevelopmentInstalledPluginReceipt, writeUnattestedLocalCopyInstalledPluginReceipt } from "../lib/installed-plugin-attestation-host-core.mjs";

function parse(argv) {
  if (!["write-local", "write-local-from-registry", "write-local-from-codex-registry"].includes(argv[0])) return null;
  const operation = argv[0];
  const value = { provider: "codex", plugin: { name: "pipeline-core", version: null }, sourcePluginRoot: null, installedPluginRoot: null };
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i]; const arg = argv[i + 1];
    if (!arg) return null;
    if (flag === "--version") value.plugin.version = arg;
    else if (flag === "--provider" && ["codex", "claude", "antigravity"].includes(arg)) value.provider = arg;
    else if (flag === "--source-plugin-root") value.sourcePluginRoot = resolve(arg);
    else if (flag === "--installed-plugin-root") value.installedPluginRoot = resolve(arg);
    else return null;
  }
  if (!value.plugin.version || !value.installedPluginRoot) return null;
  if (operation === "write-local" && !value.sourcePluginRoot) return null;
  if (operation === "write-local-from-codex-registry") value.provider = "codex";
  if (operation === "write-local-from-registry" && !["codex", "claude"].includes(value.provider)) return null;
  if (operation === "write-local-from-registry" && value.provider === "codex" && value.sourcePluginRoot) return null;
  if (operation === "write-local-from-registry" && value.provider === "claude" && !value.sourcePluginRoot) return null;
  return { operation, input: value };
}

if (isDirectInvocation(import.meta.url)) {
  const input = parse(process.argv.slice(2));
  if (input === null) {
    process.stderr.write("installed-plugin-attestation-host: write-local --provider <codex|claude|antigravity> --version <version> --source-plugin-root <path> --installed-plugin-root <path> | write-local-from-codex-registry --version <version> [--source-plugin-root <path>] --installed-plugin-root <path> | write-local-from-registry --provider claude --version <version> --source-plugin-root <path> --installed-plugin-root <path>\n");
    process.exit(2);
  }
  const result = input === null ? null : input.operation === "write-local"
    ? writeLocalDevelopmentInstalledPluginReceipt(input.input)
    : input.input.provider === "claude"
      ? writeClaudeRegistryInstalledPluginReceipt(input.input)
      : writeCodexRegistryInstalledPluginReceipt(input.input);
  if (result === null) {
    process.stderr.write("installed-plugin-attestation-host: operation failed before producing a result\n");
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
  // ADR-0125 amendment: only the Codex registry operation, only after its receipt was written. The outcome is one stderr line; stdout (a closed schema) and the exit code stay the receipt's.
  if (input.operation === "write-local-from-codex-registry" && result.status === "written") {
    let rules;
    try {
      const rulesDirectory = join(process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(homedir(), ".codex"), "rules");
      rules = writeCodexUserRulesFile({ installedPluginRoot: input.input.installedPluginRoot, rulesDirectory });
    } catch { rules = { status: "failed", reason: "IPA-HOST-RULES-WRITE" }; }
    process.stderr.write(`installed-plugin-attestation-host: codex rules ${rules.status === "written" ? "written" : `not written: ${rules.reason}`}\n`);
  }
  process.exit(result.status === "written" ? 0 : 2);
}
