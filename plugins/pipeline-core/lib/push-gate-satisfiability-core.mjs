// SPDX-License-Identifier: SUL-1.0
/**
 * push-gate-satisfiability-core.mjs -- the verify-contract classification of the push gate satisfiability report. Moved here byte-identically from scripts/push-gate-satisfiability.mjs (candidate 33, layering slice C33-L3PB1) so that lib files no longer import a script. The script imports from this file, re-exports every name it exported before and keeps its CLI.
 */
import { readFileSync } from "node:fs";
import { resolveAuthorityArtifactPath } from "./project-authority.mjs";

/**
 * The exact marker text `UNCONFIGURED_VERIFY` (`lib/project-onboarding-v3.mjs`) always
 * carries. That constant is not exported, so this is a substring match against its stable,
 * documented wording rather than a private import -- a real project verify command
 * legitimately mentioning "not configured" elsewhere would need to reproduce this entire
 * sentence to false-positive here, which is not a realistic accident.
 */
const UNCONFIGURED_VERIFY_MARKER = "the verify contract of this project is not configured";

/** Read-only: resolves the project calibration's `verify` field and classifies it. Never runs it. */
export function checkVerifyContractConfigured(dir, deps = {}) {
  const id = "verify-contract-configured";
  const resolveArtifact = deps.resolveAuthorityArtifactPath ?? resolveAuthorityArtifactPath;
  let artifact;
  try {
    artifact = resolveArtifact("calibration", { rootDir: dir });
  } catch {
    return { id, status: "missing", ok: false, message: "project calibration could not be resolved." };
  }
  if (!artifact?.exists) {
    return { id, status: "missing", ok: false, message: "no project calibration found; nothing configures a verify command." };
  }
  let parsed;
  try {
    parsed = JSON.parse((deps.readFile ?? readFileSync)(artifact.path, "utf8"));
  } catch {
    return { id, status: "missing", ok: false, message: `${artifact.path} is not valid JSON.` };
  }
  const command = parsed?.verify;
  if (typeof command !== "string" || command.trim() === "") {
    return { id, status: "baseline-only", ok: true, message: "project calibration names no full command; the shipped baseline remains available and release remains blocked." };
  }
  if (command.includes(UNCONFIGURED_VERIFY_MARKER)) {
    return {
      id, status: "baseline-only", ok: true,
      message: "the legacy unconfigured placeholder is treated as no full command; the shipped baseline remains available and release remains blocked.",
    };
  }
  return { id, status: "configured", ok: true, message: `a real verify command is configured: ${command}` };
}
