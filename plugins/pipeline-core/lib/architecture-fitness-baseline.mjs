// SPDX-License-Identifier: SUL-1.0
/**
 * The architecture baseline ratchet store reader of scripts/architecture-fitness.mjs (candidate 33, layering slice C33-L3AR2):
 * `loadBaseline`, the baseline schema id and the default root it stands on, moved here byte-identically (DEFAULT_ROOT gains `export`)
 * so that lib files no longer import the script for them. The script imports from this file and re-exports `loadBaseline` and the schema id.
 * The evaluators live in lib/architecture-fitness-evaluators.mjs and lib/architecture-fitness-core.mjs (candidate 33, layering slice C33-L3AR3).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(__dirname, "../../..");

export const SCHEMA_ARCHITECTURE_BASELINE = "pipeline.architecture-baseline.v1";

/**
 * Loads the architecture baseline ratchet store.
 */
export function loadBaseline(rootDir = DEFAULT_ROOT) {
  const baselinePath = path.join(rootDir, "architecture/baseline.json");
  if (fs.existsSync(baselinePath)) {
    try {
      return JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    } catch (err) {
      return { error: `Failed to parse ${baselinePath}: ${err.message}`, acceptedViolations: [] };
    }
  }
  return {
    schema: SCHEMA_ARCHITECTURE_BASELINE,
    baselineRevision: 1,
    acceptedViolations: [],
    ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 },
    lastEvaluatedAt: new Date().toISOString()
  };
}
