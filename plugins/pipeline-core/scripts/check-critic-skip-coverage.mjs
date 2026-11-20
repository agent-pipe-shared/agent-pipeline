#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Per-dispatch Critic disposition enforcement for dispatch-record v3. */
import { historicalFreshReviewCaptureFacts, historicalFreshReviewPacketBinding } from "../lib/historical-fresh-review-admission.mjs";
import { sha256Canonical } from "../lib/review-economy.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, realpathSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CRITIC_SKIP_SCHEMA, criticDisposition } from "../lib/critic-skip-decision.mjs";
import { DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, validateDispatchRecord, validatePreviousDispatchRecord } from "../lib/dispatch-record.mjs";
import { parseIntegrationTrailerBlock } from "../lib/commit-message-policy.mjs";
import { verifyQualityPackageIntegrationPostCommit } from "../lib/signed-quality-package.mjs";
import { checkRunnerManifestParity } from "./check-runner-manifest-parity.mjs";
import { DEFAULT_ROOT, SHA256, OID, readGit, readAbandonedV3RecoveryIndex, terminalAuthoredDelivery, readLegacyDispatchReconcileIndex, walkDispatchRecordsForReview, readCommitChangedPaths, evaluateReviewAdmission, evaluateReviewAdmissionCore, historicalAdmission } from "../lib/review-admission-read.mjs";
import { evaluateRepositoryCriticSkipCoverage } from "../lib/review-admission-read.mjs";
export { walkDispatchRecords, evaluateRepositoryCriticSkipCoverage } from "../lib/review-admission-read.mjs";
export { DEFAULT_ROOT, LEGACY_RECONCILE_SCHEMA, DEFAULT_LEGACY_RECONCILE_INDEX_PATH, ABANDONED_V3_RECOVERY_INDEX_SCHEMA, DEFAULT_ABANDONED_V3_RECOVERY_INDEX_PATH, readAbandonedV3RecoveryIndex, readLegacyDispatchReconcileIndex, criticAddendumBindingFinding, verifyCriticDispositionAddendumForRecord, readCommitChangedPaths, evaluateReviewAdmission } from "../lib/review-admission-read.mjs";


export { createLocalDispatchEvidenceBinding, evaluateSignedQualityImportReviewAdmission, observeHistoricalFreshReviewTargetAuthority } from "../lib/critic-skip-coverage-range.mjs";

function runCli() {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf("--root");
  if (args.length && (rootIndex !== 0 || args.length !== 2)) {
    process.stderr.write("usage: check-critic-skip-coverage.mjs [--root <repository>]\n");
    process.exitCode = 2; return;
  }
  const result = evaluateRepositoryCriticSkipCoverage({ root: rootIndex === 0 ? args[1] : DEFAULT_ROOT });
  for (const finding of result.readFindings) process.stderr.write(`CRITIC-SKIP-COVERAGE ${finding}\n`);
  process.stdout.write(`Critic-skip coverage: ${result.applicableRecordCount} applicable v3/v4, ${result.skipRecordCount} skipped, ${result.requiredRecordCount} required-pending, ${result.criticEvidenceRecordCount} evidenced, ${result.legacyRecordCount} legacy (schema ${CRITIC_SKIP_SCHEMA}) -- ${result.reason}\n`);
  if (!result.ok) process.exitCode = result.readFindings.some((finding) => /unreadable|invalid JSON/u.test(finding)) ? 2 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();

// Dedicated source-private METHOD binding; ordinary Critic/M2/M3 admission is unchanged.
export { createLocalControlledMethodDispatchEvidenceBinding, inspectLocalControlledMethodDispatchEvidenceBinding } from "../lib/controlled-method-dispatch-observation.mjs";
