#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import {
  RUNNER_UNINSTALL_ERROR_SCHEMA,
  SUPPORTED_RUNNERS,
  SUPPORTED_SCOPES,
  applyRunnerUninstall,
  planRunnerUninstall,
} from "../lib/runner-uninstall.mjs";

export const USAGE = "Usage: runner-uninstall.mjs <plan|apply> --runner <antigravity|claude|codex|all> [--scope user|project] [--include-marketplace] [--home <dir>] [--plan-sha256 <64-hex> --activate] [--json]";

export function helpText() {
  return [
    USAGE,
    "",
    "Global runner plugin uninstaller for Agent Pipeline (Claude Code, Codex, Antigravity).",
    "",
    "Verbs:",
    "  plan    Read-only preview. Lists entries/directories/commands to remove and computes planSha256.",
    "  apply   Executes the reviewed plan. Requires --plan-sha256 <64-hex> and --activate.",
    "",
    "Flags:",
    "  --runner <name>         Required: antigravity | claude | codex | all",
    "  --scope <scope>         Optional (default: user): user | project (passed to Claude CLI)",
    "  --include-marketplace   Also remove the agent-pipeline marketplace registration (Claude/Codex)",
    "  --home <dir>            Override home directory for Antigravity config/view inspection",
    "  --plan-sha256 <64-hex>  Required for apply; must match the current planSha256",
    "  --activate              Required for apply; explicit activation guard",
    "  --json                  Emit structured JSON output",
    "  --help, -h              Print this help and exit 0",
    "",
    "Runner behavior:",
    "  antigravity  Removes only Pipeline-owned entries from ~/.gemini/config/{plugins,hooks,external-hooks}.json,",
    "               ~/.agent-pipeline/agy-runner-view/view-*, and stale managed copies under ~/.gemini/config/plugins/.",
    "               Preserves unrelated plugins/hooks, PO signing keys (~/.agent-pipeline/keys, ~/.config/agent-pipeline),",
    "               and user repositories. Fails closed without mutating if JSON is malformed or symlinked.",
    "  claude       Runs native CLI: claude plugin uninstall pipeline-core@agent-pipeline --scope <user|project>",
    "               (plus marketplace remove with --include-marketplace) and claude plugin list --json readback.",
    "  codex        Runs native CLI: codex plugin remove pipeline-core@agent-pipeline",
    "               (plus marketplace remove with --include-marketplace) and codex plugin list --json readback.",
    "  all          Combines antigravity, claude, and codex under a single deterministic planSha256.",
    "",
    "Security boundary (PO-terminal-only):",
    "  `apply` MUST be run by the PO in an attended interactive terminal (TTY) and requires typing 'uninstall'.",
    "  Non-interactive/agent invocations fail closed with RU-TTY-REQUIRED; guards block agents from disabling their own plugin.",
    "  Never hand-edit Claude or Codex cache/config files.",
    "",
    "Examples (POSIX sh):",
    "  node \"<plugin-root>/scripts/runner-uninstall.mjs\" plan --runner all",
    "  node \"<plugin-root>/scripts/runner-uninstall.mjs\" apply --runner all --plan-sha256 \"<planSha256>\" --activate",
    "",
    "Examples (PowerShell):",
    "  node \"<plugin-root>\\scripts\\runner-uninstall.mjs\" plan --runner all",
    "  node \"<plugin-root>\\scripts\\runner-uninstall.mjs\" apply --runner all --plan-sha256 \"<planSha256>\" --activate",
    "",
    "Post-uninstall:",
    "  1. Fully restart the affected runner host(s) (Claude Code, Codex, Antigravity).",
    "  2. To release individual opted-in repositories, run: node \"<plugin-root>/scripts/project-uninstall.mjs\" --help",
  ].join("\n");
}

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    return { help: true };
  }
  const jsonRequested = argv.includes("--json");
  const [verb, ...rest] = argv;
  if (!["plan", "apply"].includes(verb)) {
    throw Object.assign(new Error("RU-CLI: expected verb 'plan' or 'apply' (or --help)"), { code: "RU-CLI", json: jsonRequested });
  }
  const valueFlags = new Set(["--runner", "--scope", "--home", "--plan-sha256"]);
  const boolFlags = new Set(["--include-marketplace", "--activate", "--json"]);
  const seen = new Map();

  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    if (seen.has(flag)) throw Object.assign(new Error(`RU-CLI: duplicate flag ${flag}`), { code: "RU-CLI", json: jsonRequested });
    if (boolFlags.has(flag)) {
      seen.set(flag, true);
    } else if (valueFlags.has(flag)) {
      const value = rest[++i];
      if (!value || value.startsWith("--")) {
        throw Object.assign(new Error(`RU-CLI: ${flag} requires a value`), { code: "RU-CLI", json: jsonRequested });
      }
      seen.set(flag, value);
    } else {
      throw Object.assign(new Error(`RU-CLI: unknown flag ${flag}`), { code: "RU-CLI", json: jsonRequested });
    }
  }

  const runner = seen.get("--runner");
  if (!SUPPORTED_RUNNERS.includes(runner)) {
    throw Object.assign(new Error(`RU-CLI: --runner must be one of ${SUPPORTED_RUNNERS.join("|")}`), { code: "RU-CLI", json: jsonRequested });
  }
  const scope = seen.get("--scope") ?? "user";
  if (!SUPPORTED_SCOPES.includes(scope)) {
    throw Object.assign(new Error(`RU-CLI: --scope must be one of ${SUPPORTED_SCOPES.join("|")}`), { code: "RU-CLI", json: jsonRequested });
  }
  if (verb === "plan" && (seen.has("--activate") || seen.has("--plan-sha256"))) {
    throw Object.assign(new Error("RU-CLI: --activate and --plan-sha256 are only valid with apply"), { code: "RU-CLI", json: jsonRequested });
  }
  if (verb === "apply") {
    if (seen.get("--activate") !== true || !/^[a-f0-9]{64}$/.test(seen.get("--plan-sha256") ?? "")) {
      throw Object.assign(new Error("RU-CLI: apply requires --activate and --plan-sha256 <64-hex>"), { code: "RU-CLI", json: jsonRequested });
    }
  }

  return {
    help: false,
    verb,
    runner,
    scope,
    includeMarketplace: seen.get("--include-marketplace") === true,
    homeDir: seen.get("--home"),
    planSha256: seen.get("--plan-sha256") ?? null,
    activate: seen.get("--activate") === true,
    json: jsonRequested,
  };
}

function formatTextPlan(plan) {
  const lines = [
    `Runner uninstall plan (${plan.runner})`,
    `planSha256: ${plan.planSha256}`,
    `homeDir: ${plan.homeDir}`,
  ];
  if (plan.runners.antigravity) {
    lines.push(`antigravity JSON targets: ${plan.runners.antigravity.targets.length}`);
    for (const t of plan.runners.antigravity.targets) lines.push(`  - ${t.path} (remove ${t.removeCount})`);
    lines.push(`antigravity directories: ${plan.runners.antigravity.directories.length}`);
    for (const d of plan.runners.antigravity.directories) lines.push(`  - ${d}`);
  }
  for (const name of ["claude", "codex"]) {
    if (!plan.runners[name]) continue;
    lines.push(`${name} commands:`);
    for (const c of plan.runners[name].commands) lines.push(`  - ${c.cmd} ${c.args.join(" ")}`);
    lines.push(`  - readback: ${plan.runners[name].readbackCommand.cmd} ${plan.runners[name].readbackCommand.args.join(" ")}`);
  }
  lines.push("", "Reminders:", ...plan.reminders.map((r) => `  - ${r}`));
  return lines.join("\n");
}

function formatTextResult(result) {
  const lines = [`Runner uninstall result (${result.runner}): ${result.status}`, `planSha256: ${result.planSha256}`];
  for (const [name, info] of Object.entries(result.runners)) {
    lines.push(`  ${name}: ${info.status}`);
  }
  lines.push("", "Reminders:", ...result.reminders.map((r) => `  - ${r}`));
  return lines.join("\n");
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const stdout = deps.stdout ?? ((text) => process.stdout.write(`${text}\n`));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(`${text}\n`));
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    const code = err.code ?? "RU-CLI";
    if (err.json) stdout(JSON.stringify({ schema: RUNNER_UNINSTALL_ERROR_SCHEMA, status: "refused", code, message: err.message }));
    else stderr(`Refused (${code}): ${err.message}`);
    return 1;
  }

  if (parsed.help) {
    stdout(helpText());
    return 0;
  }

  try {
    if (parsed.verb === "plan") {
      const plan = planRunnerUninstall(parsed);
      stdout(parsed.json ? JSON.stringify(plan) : formatTextPlan(plan));
      return 0;
    }
    const result = await applyRunnerUninstall(parsed, deps);
    stdout(parsed.json ? JSON.stringify(result) : formatTextResult(result));
    return result.status === "failed" ? 1 : 0;
  } catch (err) {
    const code = err.code ?? "RU-FAILED";
    if (parsed.json) stdout(JSON.stringify({ schema: RUNNER_UNINSTALL_ERROR_SCHEMA, status: "refused", code, message: err.message }));
    else stderr(`Refused (${code}): ${err.message}`);
    return 1;
  }
}

if (isDirectInvocation(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  });
}
