#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-fitness.mjs -- Architecture Fitness Evaluator and Ratchet Store.
 * (WP-D3, Issue #106, AC-10, AC-18, AC-21, Spec §7.3, Doctrine §2.10, §3.3 & §4)
 *
 * Mechanically evaluates the 10 agent-first architecture property classes across
 * planning, candidate, pre-close, push, and CI boundaries, enforcing the
 * deterministic-pass rule (AC-10), anti-fragmentation rule (AC-21), map currency (AC-18),
 * and baseline ratchet adoption.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { OUTCOME_PASS, OUTCOME_FINDING, OUTCOME_EXCEPTED, OUTCOME_UNAVAILABLE } from "../lib/architecture-fitness-evaluators.mjs";
import { evaluateArchitectureFitness, fitnessCheckVerdict, runFitnessQualification } from "../lib/architecture-fitness-core.mjs";
export {
  SCHEMA_FITNESS_EVIDENCE,
  OUTCOME_PASS,
  OUTCOME_FINDING,
  OUTCOME_UNAVAILABLE,
  OUTCOME_UNSUPPORTED,
  OUTCOME_UNKNOWN,
  OUTCOME_EXCEPTED,
  EVALUATION_MODES,
  PROPERTY_CLASSES,
  loadFitnessModel,
  saveBaseline,
  applyRatchet,
  extractJsImports,
  evaluateModuleIdentityOwnership,
  evaluateContractPresenceFreshness,
  evaluateDependencyDirectionCycles,
  evaluateBoundaryCrossing,
  evaluateAuthorityEffectOwnership,
  evaluateVerificationLocality,
  evaluateNavigationCurrency
} from "../lib/architecture-fitness-evaluators.mjs";
export {
  evaluateParallelOverlap,
  evaluateProfileDrift,
  evaluateCalibratedFrictionThresholds,
  enforceDeterministicPassRule,
  enforceAntiFragmentation,
  FITNESS_MODEL_RELATIVE_PATH,
  SCHEMA_FITNESS_QUALIFICATION,
  FITNESS_BOUNDARY_MODES,
  inspectFitnessModelMaterialization,
  qualifyFitnessModelRun,
  runFitnessQualification,
  evaluateSizeBudgets,
  evaluateArchitectureFitness,
  fitnessCheckVerdict
} from "../lib/architecture-fitness-core.mjs";
export { SCHEMA_ARCHITECTURE_BASELINE, loadBaseline } from "../lib/architecture-fitness-baseline.mjs";

const USAGE = [
  "Usage: architecture-fitness.mjs [--root <dir>] [--mode <planning|dispatch|candidate|pre-close|push|ci>]",
  "  [--check] [--json] [--checkpoint] [--qualify --commit <sha>] [--diff <path>...]",
  "  [--help|-h]",
].join("\n");

// CLI handler
function runCli() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  let rootDir = process.cwd();
  let mode = "candidate";
  let check = false;
  let json = false;
  let checkpoint = false;
  let qualify = false;
  let commit = null;
  const diffPaths = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--root" && args[i + 1]) {
      rootDir = path.resolve(args[++i]);
    } else if (args[i] === "--mode" && args[i + 1]) {
      mode = args[++i];
    } else if (args[i] === "--check") {
      check = true;
    } else if (args[i] === "--json") {
      json = true;
    } else if (args[i] === "--checkpoint") {
      checkpoint = true;
    } else if (args[i] === "--qualify") {
      qualify = true;
    } else if (args[i] === "--commit" && args[i + 1]) {
      commit = args[++i];
    } else if (args[i] === "--diff" && args[i + 1]) {
      while (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        diffPaths.push(args[++i]);
      }
    }
  }

  // AC-155: execute a materialized model as a candidate check and report whether it qualified for --commit.
  if (qualify) {
    const qualification = runFitnessQualification({ rootDir, mode, candidateCommit: commit });
    console.log(JSON.stringify(qualification));
    process.exitCode = qualification.status === "qualified" || qualification.status === "not-applicable" ? 0 : 1;
    return;
  }

  const result = evaluateArchitectureFitness({
    rootDir,
    mode,
    checkpoint,
    candidatePaths: diffPaths.length > 0 ? diffPaths : undefined
  });

  // C75 L2 R-15: classes 9 and 10 need history (an accepted snapshot, measured calibration) that a greenfield has not got yet; they are `not-applicable`, never an exit 1.
  // A finding, an unmeasured class 1 to 8, an unknown or an unsupported class keeps its non-zero exit (fitnessCheckVerdict).
  const verdict = fitnessCheckVerdict(result);
  const notApplicable = new Set(verdict.unavailable.map((entry) => entry.classId));

  if (json) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = verdict.pass ? 0 : 1;
    return;
  }

  if (check) {
    if (!verdict.pass) {
      console.error(`Architecture fitness check FAILED (status: ${result.overallStatus}):`);
      for (const outcome of result.outcomes) {
        if (outcome.outcome === OUTCOME_FINDING) {
          console.error(`  - [${outcome.propertyId}] ${outcome.details}`);
        }
      }
      process.exitCode = 1;
      return;
    }
    if (verdict.label === "pass-with-unavailable") {
      console.log(`Architecture fitness check pass-with-unavailable: ${result.summary.passCount} classes pass; no finding. Reported not-applicable, not failing (no history on this project yet: class 9 needs an accepted snapshot, class 10 a measured calibration): ${verdict.unavailable.map((entry) => `class ${entry.classId} ${entry.propertyId}`).join(", ")}.`);
      process.exitCode = 0;
      return;
    }
    console.log(`Architecture fitness check PASSED: all property classes evaluated (${result.summary.passCount} pass, ${result.summary.exceptedCount} excepted).`);
    process.exitCode = 0;
    return;
  }

  console.log(`Architecture Fitness Evaluation (${mode}): ${verdict.pass && notApplicable.size > 0 ? verdict.label : result.overallStatus}`);
  for (const outcome of result.outcomes) {
    const label = outcome.outcome === OUTCOME_UNAVAILABLE && notApplicable.has(outcome.classId) ? "not-applicable" : outcome.outcome;
    console.log(`  - ${outcome.propertyId}: ${label} (${outcome.details})`);
  }
  process.exitCode = verdict.pass ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runCli();
}
