// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-baseline.mjs -- Architecture Baseline Assessment & Evaluator.
 *
 * Implements the 5 deterministic significance axes from Issue #99 / WP-D1
 * and evaluates whether changes trigger an initial ADR requirement, are
 * covered by existing baseline ADRs, or represent routine implementation details.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { compileDecisionSummary, validateArchitectureDecision, evaluateArchitectureBaseline } from "../lib/architecture-baseline-core.mjs";
export { SCHEMA_BASELINE_RESULT, SCHEMA_DECISION, SCHEMA_DECISION_V2, SCHEMA_DECISION_SUMMARY, STATUS_INITIAL_ADR_REQUIRED, STATUS_BASELINE_SUFFICIENT, STATUS_NO_MATERIAL_DECISION, SIGNIFICANCE_AXES, normalizePath, isNonMaterialPath, evaluateSignificanceAxes, checkBaselineAdrs, getChangedFilesFromGit, evaluateArchitectureBaseline, compileDecisionSummary, validateArchitectureDecision } from "../lib/architecture-baseline-core.mjs";

function parseArgs(args) {
  const options = {
    format: "text",
    root: process.cwd()
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--root" && i + 1 < args.length) {
      options.root = args[++i];
    } else if (arg === "--diff" && i + 1 < args.length) {
      options.diff = args[++i];
    } else if (arg === "--from" && i + 1 < args.length) {
      options.from = args[++i];
    } else if (arg === "--through" && i + 1 < args.length) {
      options.through = args[++i];
    } else if (arg === "--format" && i + 1 < args.length) {
      options.format = args[++i];
    } else if (arg === "--compile-summary") {
      options.compileSummary = true;
    } else if (arg === "--validate" && i + 1 < args.length) {
      options.validatePath = args[++i];
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    }
  }
  return options;
}

function printHelp() {
  console.log([
    "architecture-baseline.mjs -- Architecture Baseline Assessment",
    "",
    "Usage:",
    "  architecture-baseline.mjs --root <path> [--diff <ref> | --from <sha> --through <sha>] [--format json|text]",
    "  architecture-baseline.mjs --root <path> --compile-summary",
    "  architecture-baseline.mjs --validate <adr-path>",
    "",
    "Options:",
    "  --root <path>              Repository root path (default: current directory)",
    "  --diff <ref>               Git ref or commit to diff against",
    "  --from <sha> --through <sha> Diff range between two commit SHAs",
    "  --format <json|text>       Output format (default: text)",
    "  --compile-summary          Compile ADR estate into project/architecture-decisions.compiled.json",
    "  --validate <file>          Validate an architecture decision record against schema",
    "  --help                     Show this help text"
  ].join("\n"));
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  if (options.compileSummary) {
    const summary = compileDecisionSummary(options.root);
    if (options.format === "json") {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log("Compiled " + summary.count + " decisions into project/architecture-decisions.compiled.json");
    }
    process.exit(0);
  }

  if (options.validatePath) {
    try {
      const record = JSON.parse(fs.readFileSync(options.validatePath, "utf8"));
      const result = validateArchitectureDecision(record);
      // The digest binds the sibling Markdown (skill capability 7); a sidecar whose digest drifted fails here, not at submit-plan.
      const sibling = options.validatePath.replace(/\.json$/u, ".md");
      if (result.valid && sibling !== options.validatePath && fs.existsSync(sibling)
        && createHash("sha256").update(fs.readFileSync(sibling)).digest("hex") !== record.digest) {
        result.valid = false;
        result.errors.push("$.digest: digest does not match the SHA-256 of " + path.basename(sibling));
      }
      if (result.valid) {
        console.log("Validation PASSED: " + options.validatePath);
        process.exit(0);
      } else {
        console.error("Validation FAILED: " + options.validatePath);
        result.errors.forEach((err) => console.error("  - " + err));
        process.exit(1);
      }
    } catch (err) {
      console.error("Error reading file for validation: " + err.message);
      process.exit(1);
    }
  }

  const result = evaluateArchitectureBaseline(options);

  if (options.format === "json") {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Architecture Baseline Assessment");
    console.log("================================");
    console.log("Status:         " + result.status);
    console.log("Recommendation: " + result.recommendation);
    console.log("");
    console.log("Significance Axes Evaluated:");
    for (const axis of result.axesEvaluated) {
      const mark = axis.triggered ? "[TRIGGERED]" : "[CLEAR]";
      console.log("  " + mark.padEnd(12) + " " + axis.name);
    }
    if (result.matches.length > 0) {
      console.log("");
      console.log("Matches (" + result.matches.length + " triggers):");
      for (const m of result.matches) {
        console.log("  - [" + m.axis + "] " + m.path + ": " + m.reason);
      }
    } else {
      console.log("");
      console.log("No material architectural axes were triggered by the evaluated changes.");
    }
  }

  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
