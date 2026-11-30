// SPDX-License-Identifier: SUL-1.0
// Write-free home of the agent max-turns read (C72 W6-DC2): moved byte-identically out of lib/dispatch-budget-binding.mjs, which re-exports it.
// This module reads one agent definition file and nothing else; it carries no persistence of the pending-binding store.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const AGENT_DEFINITION_NAME = /^[a-zA-Z0-9_-]+$/u;
const AGENT_FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/u;
const AGENT_MAX_TURNS_LINE = /^maxTurns:[ \t]*(\d+)[ \t\r]*$/mu;

// The plugin root this module itself ships in (lib/ -> plugin root). Computed lazily and
// defensively: a module-load throw here would take down every importer of this kernel entry.
function modulePluginRoot() {
  try { return fileURLToPath(new URL("..", import.meta.url)); }
  catch { return null; }
}

/**
 * The ONE reader of an agent's `maxTurns` (single source of truth: the `maxTurns:` line in the
 * YAML frontmatter of `<pluginRoot>/agents/<name>.md`). Every consumer that needs a role's tier
 * limit -- the budget policy, the budget guard, the calibration validator -- derives it here, so
 * no second copy of the number can drift from the agent definition.
 *
 * `agentType` may carry a `<host>:` prefix (`pipeline-core:critic`) or be bare (`critic`).
 * `pluginRoot` defaults to the plugin this module ships in -- the same plugin the budget guard
 * ships in and resolves from; only a test seam or a hermetic fake filesystem passes its own.
 * `dependencies.existsSyncFn` / `readFileSyncFn` are injectable for tests.
 * Returns a positive safe integer, or null (never throws) when the definition is missing,
 * has no frontmatter, or carries no well-formed `maxTurns:` line.
 */
export function readAgentMaxTurns(agentType, pluginRoot = modulePluginRoot(), dependencies = {}) {
  if (typeof agentType !== "string" || typeof pluginRoot !== "string" || pluginRoot === "") return null;
  const name = agentType.includes(":") ? agentType.slice(agentType.indexOf(":") + 1) : agentType;
  if (!AGENT_DEFINITION_NAME.test(name)) return null;
  const existsSyncFn = dependencies?.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies?.readFileSyncFn ?? readFileSync;
  try {
    const definitionPath = join(pluginRoot, "agents", `${name}.md`);
    if (!existsSyncFn(definitionPath)) return null;
    const content = readFileSyncFn(definitionPath, "utf8");
    if (typeof content !== "string") return null;
    const frontmatter = AGENT_FRONTMATTER.exec(content);
    if (frontmatter === null) return null;
    const line = AGENT_MAX_TURNS_LINE.exec(frontmatter[1]);
    if (line === null) return null;
    const value = Number(line[1]);
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}
