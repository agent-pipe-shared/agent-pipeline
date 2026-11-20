#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Offline, source-derived human view of the governed architecture map. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adrDraftReferenceWarnings, loadMapBundle } from "./module-inventory.mjs";
import { OUTPUT, architectureOverview, checkArchitectureOverview, writeArchitectureOverview } from "../lib/architecture-overview.mjs";
export { renderArchitectureOverview, architectureOverview, checkArchitectureOverview, writeArchitectureOverview } from "../lib/architecture-overview.mjs";

// The tool ships in an installed plugin; its default target is the consuming
// repository, never the plugin or marketplace installation directory.
const DEFAULT_ROOT = process.cwd();

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let root = DEFAULT_ROOT;
  let mode = "--check";
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--root" && args[index + 1]) root = resolve(args[++index]);
    else if (["--check", "--write"].includes(args[index]) && mode === "--check") mode = args[index];
    else { process.stderr.write("Usage: generate-architecture-overview.mjs [--root <repo>] [--check|--write]\n"); process.exit(2); }
  }
  try {
    architectureOverview(root);
    // C28-PLAN-GATES: the view prints what the design said, so a cited draft is named here instead of rewritten (the bytes are a signed target).
    for (const line of adrDraftReferenceWarnings(loadMapBundle(root).modules)) process.stderr.write(`${line}\n`);
    if (mode === "--write") {
      writeArchitectureOverview(root);
      process.stdout.write(`Generated ${OUTPUT}\n`);
    } else {
      const result = checkArchitectureOverview(root);
      process.stdout.write(result.ok ? `Architecture overview current: ${OUTPUT}\n` : `Architecture overview stale: run node plugins/pipeline-core/scripts/generate-architecture-overview.mjs --write\n`);
      if (!result.ok) process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write(`Architecture overview unavailable: ${error.message}\n`);
    process.exitCode = 2;
  }
}
