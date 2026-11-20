#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * module-inventory.mjs -- Governed module inventory loader, validator, and path resolver.
 * (WP-D2, Issue #104, AC-8, AC-22, AC-23, Spec §7.2, Doctrine §3)
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { getModuleInventorySchema, extractFrontmatter, loadConceptFile, loadMapBundle, adrDraftReferenceSlug, adrDraftReferenceFindings, adrDraftReferenceWarnings, pathMatchesPattern, resolveModuleForPath, getReentryReadingOrder, inspectArchitectureReentryPointer } from "../lib/architecture-module-inventory.mjs";
export { getModuleInventorySchema, extractFrontmatter, loadConceptFile, loadMapBundle, adrDraftReferenceSlug, adrDraftReferenceFindings, adrDraftReferenceWarnings, pathMatchesPattern, resolveModuleForPath, getReentryReadingOrder, inspectArchitectureReentryPointer } from "../lib/architecture-module-inventory.mjs";

// CLI handler
function runCli() {
  const args = process.argv.slice(2);
  let rootDir = process.cwd();
  let check = false;
  let checkReentryPointer = false;
  let json = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--root" && args[i + 1]) {
      rootDir = path.resolve(args[++i]);
    } else if (args[i] === "--check") {
      check = true;
    } else if (args[i] === "--check-reentry-pointer") {
      checkReentryPointer = true;
    } else if (args[i] === "--json") {
      json = true;
    }
  }

  if (checkReentryPointer) {
    const pointer = inspectArchitectureReentryPointer(rootDir);
    const result = {
      schema: "pipeline.architecture-reentry-pointer-check.v1",
      ok: pointer.ok,
      code: pointer.code,
      path: "AGENTS.md",
      mapPath: "architecture/map/index.md",
      bootstrapExecuted: false,
    };
    if (json) console.log(JSON.stringify(result, null, 2));
    else if (result.ok) console.log("Architecture re-entry pointer present; host bootstrap not checked.");
    else console.error(`Architecture re-entry pointer check FAILED: ${result.code}. Preserve AGENTS.md and add a Markdown link to architecture/map/index.md.`);
    process.exit(result.ok ? 0 : 1);
  }

  const result = loadMapBundle(rootDir);
  for (const line of adrDraftReferenceWarnings(result.modules)) console.error(line);

  if (json) {
    const output = {
      schema: "pipeline.module-inventory.v1",
      mapBundlePath: "architecture/map",
      modules: result.modules
    };
    console.log(JSON.stringify(output, null, 2));
    process.exit(result.ok ? 0 : 1);
  }

  if (check) {
    if (!result.ok) {
      console.error("Module inventory check FAILED:");
      result.errors.forEach((err) => console.error(`  - ${err}`));
      process.exit(1);
    }
    console.log(`Module inventory check PASSED: ${result.modules.length} governed modules validated.`);
    process.exit(0);
  }

  console.log(`Governed modules (${result.modules.length}):`);
  for (const mod of result.modules) {
    console.log(`  - ${mod.id}: ${mod.responsibility}`);
    console.log(`    ownedPaths: ${mod.ownedPaths.join(", ")}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runCli();
}
