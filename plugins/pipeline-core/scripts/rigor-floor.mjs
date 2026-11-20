// SPDX-License-Identifier: SUL-1.0
/**
 * rigor-floor.mjs -- Deterministic Minimum Rigor Floor Derivation.
 *
 * Implements pure derivation of minimum lifecycle rigor floor from change surface,
 * reversibility, and observable inputs (WP-B1, Issue #105, AC-7, Spec §5.1).
 */

import fs from "node:fs";
import path from "node:path";
import { deriveMinimumRigor, inferInputsFromRepo } from "../lib/rigor-floor-core.mjs";
export { SCHEMA_RIGOR_DERIVATION, DEFAULT_DERIVATION_REVISION, PROFILES, PROFILE_RANKS, BASE_EVIDENCE_CLASSES, KNOWN_DIMENSIONS, PROTECTED_PATTERNS, CONTRACT_PATTERNS, normalizePath, isProtectedPath, isContractPath, canonicalJson, computeInputDigest, normalizeInputs, deriveMinimumRigor, inferInputsFromRepo, deriveLifecycleRigorObservation } from "../lib/rigor-floor-core.mjs";

/**
 * Load policy file from path or root directory.
 */
export function loadPolicy(rootOrPath) {
  let candidate = rootOrPath;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "policies", "rigor-derivation.v1.json");
  }
  if (!fs.existsSync(candidate)) {
    // Fallback relative to import.meta.url
    const fallback = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../policies/rigor-derivation.v1.json");
    if (fs.existsSync(fallback)) candidate = fallback;
  }
  if (fs.existsSync(candidate)) {
    try {
      return JSON.parse(fs.readFileSync(candidate, "utf8"));
    } catch {
      // ignore parse error, return null
    }
  }
  return null;
}

/**
 * CGR-16: the readout of a derivation. An escalation caused by an input nobody could observe is a precaution, not a finding about
 * the change, so the two are listed apart. Pure projection; the derivation (and therefore its digest) is not touched.
 */
export function rigorReadout(result) {
  const prefix = "UNAVAILABLE_OR_UNKNOWN_INPUT:";
  const all = Array.isArray(result?.escalationTriggers) ? result.escalationTriggers : [];
  return {
    unknownInputs: all.filter((code) => code.startsWith(prefix)).map((code) => code.slice(prefix.length)),
    triggers: all.filter((code) => !code.startsWith(prefix)),
  };
}

export function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    inputsPath: null,
    format: "text"
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root" && i + 1 < argv.length) {
      options.root = path.resolve(argv[++i]);
    } else if (arg === "--inputs" && i + 1 < argv.length) {
      options.inputsPath = path.resolve(argv[++i]);
    } else if (arg === "--format" && i + 1 < argv.length) {
      options.format = argv[++i];
    }
  }

  return options;
}

export function main() {
  const options = parseArgs(process.argv);
  const policy = loadPolicy(options.root);

  let rawInputs = null;
  if (options.inputsPath) {
    try {
      rawInputs = JSON.parse(fs.readFileSync(options.inputsPath, "utf8"));
    } catch (err) {
      console.error("Failed to read inputs file: " + err.message);
      process.exit(1);
    }
  } else {
    rawInputs = inferInputsFromRepo(options.root);
  }

  const result = deriveMinimumRigor(rawInputs, policy);

  const readout = rigorReadout(result);
  if (options.format === "json") {
    // The JSON form is the schema-bound derivation (schemas/pipeline.rigor-derivation.v1.json forbids extra keys); a consumer
    // that wants the split calls rigorReadout(result).
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log("Minimum Rigor Floor Derivation");
    console.log("===============================");
    console.log("minProfile:              " + result.minProfile);
    console.log("derivationRevision:      " + result.derivationRevision);
    console.log("inputDigest:             " + result.inputDigest);
    console.log("requiredEvidenceClasses: " + result.requiredEvidenceClasses.join(", "));
    console.log("triggers:                " + (readout.triggers.length > 0 ? readout.triggers.join(", ") : "none"));
    console.log("unknown inputs (not triggers): " + (readout.unknownInputs.length > 0 ? readout.unknownInputs.join(", ") : "none")
      + (readout.unknownInputs.length > 0 ? " (each raises the floor as a precaution until it is observed)" : ""));
    if (result.disagreementLog) {
      console.log("");
      console.log("DISAGREEMENT LOG:");
      console.log("  Selected: " + result.disagreementLog.selected);
      console.log("  Derived:  " + result.disagreementLog.derived);
      console.log("  Reason:   " + result.disagreementLog.reason);
    }
    console.log("");
    console.log("Explanation: " + result.explanation);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  main();
}
