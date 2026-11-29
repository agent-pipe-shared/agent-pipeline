#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// G20-25: the consumer Verify dispatcher for the baseline-security suite. It runs the configured scanners in the normal delivery
// path (before G20-25 no Verify suite called any, so the configured security gate never executed). A calibration without the gate
// is "not applicable" unless its stakes are critical, which refuses with the repair that configures the gate; a critical calibration
// refuses a scanner that did not execute.
//
// It is its own dispatcher, not a branch of consumer-verify-check.mjs: that file is a never-liftable guard kernel path, and the
// security scan pulls in the whole scanner tree (adapters, evaluators, diagnostics). verify-evidence-producer.mjs hands this
// module's URL to the consumer adapter, which imports it by URL, so no kernel file imports or spawns the scanner tree (GMWKC01).
import { existsSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  SECURITY_CAPABILITY_ELEMENT, declaredSecurityCapabilities, elementsOfCompletedScan, isCriticalStakes, readCalibrationStakes, readScannerExceptions, requiredCapabilityRefusals,
  scannerNotExecutedRefusal, securityGateNotConfiguredRefusal, unexcusedNotExecuted,
} from "../lib/security-close-status.mjs";
import { gateConfig, loadManifest } from "../lib/manifest.mjs";
import { resolveEvidenceRoot } from "./security-scan-cli-support.mjs";

export const SECURITY_SCAN_SCRIPT = fileURLToPath(new URL("./security-scan.mjs", import.meta.url));

// C70-H2 (AC-264, Codex greenfield X5): the close (finish-feature.mjs, stage security-scan) runs `security-scan.mjs --root <root>` for every project, gate or no
// gate, and stops (ONESHOT-SECURITY-BLOCKING) on every non-zero exit; the scan's exit already folds in the gate mode (blocking 2, warn 1, off 0, no gate =
// blocking). This check runs the same scan, in snapshot mode (the close scans a frozen clean candidate, Verify runs before the commit and its dirty tree must
// not read as an uncertain candidate), and compares on the gitleaks result only: a gitleaks finding with a non-zero scan exit is the close's stop, refused here.
const SCAN_OUTPUTS = ["security-latest.json", "security-latest.v2.json", "security-latest.v2.verdict.json", "security-latest.diagnostics.json"];
function gitleaksFindings(evidenceDirectory) {
  try {
    const evidence = JSON.parse(readFileSync(join(evidenceDirectory, "security-latest.json"), "utf8"));
    const entry = evidence.scanners.find((scanner) => scanner?.tool === "gitleaks");
    if (entry?.status !== "FINDINGS") return { count: 0, named: [] };
    // Rule, path and line only: never the secret value (the finding records carry none).
    const named = (Array.isArray(evidence.findings) ? evidence.findings : []).filter((finding) => finding?.tool === "gitleaks").slice(0, 5).map((finding) => `${finding.rule ?? "unknown-rule"} at ${finding.path ?? "unknown path"}${Number.isInteger(finding.line) ? `:${finding.line}` : ""}`);
    return { count: Number(entry.findingCount) || named.length || 1, named };
  } catch { return { count: 0, named: [] }; /* unreadable evidence: nothing to compare, the scan's own exit decides as before */ }
}
function secretFindingRefusal({ count, named }) {
  return `SEC-VERIFY-SECRET-FINDING: gitleaks reported ${count} finding(s) on this candidate${named.length > 0 ? `: ${named.join("; ")}` : ""} (scan evidence: evidence/security-latest.json). `
    + "The close's own security scan would stop on it (ONESHOT-SECURITY-BLOCKING) after the Critic round; fix it now: rename the binding or move the value out of the source, "
    + "or put the finding on the scanner's own ignore route with a reason (see the close-feature skill), commit, then run Verify again.";
}

export function runSecurityCloseCheck(root, env = process.env, { spawn = spawnSync } = {}) {
  const loaded = loadManifest(root);
  const gate = gateConfig(loaded.manifest, "security");
  // C28: the capabilities the project declared mandatory (security.required_capabilities); without a declaration a skipped scanner stays a warning in the scan output.
  const declared = declaredSecurityCapabilities(loaded.manifest);
  const runScan = () => spawn(process.execPath, [SECURITY_SCAN_SCRIPT, "--root", root, "--scan-mode", "snapshot"], { cwd: root, stdio: "inherit", env });
  if (loaded.status === "absent" || !gate || gate.mode === "off") {
    if (declared.length > 0) { for (const line of requiredCapabilityRefusals({ declared, gateActive: false })) console.error(line); return 1; }
    const refusal = securityGateNotConfiguredRefusal(root, "this Verify run");
    if (refusal) { console.error(refusal); return 1; }
    // The close scans a project without a gate too (its absent-key mode is blocking); mode off exits 0 in the scan, so only the absent gate is compared.
    if (!gate) {
      // A project without a gate keeps no delivery evidence from this scan: an output it newly created is removed again, and one that already existed (the close binds
      // its digest into the final record) gets its bytes back, once the scan has been read; a refusal keeps the new evidence, it holds the findings.
      // The scan writes to the canonical checkout root, which is not `root` in a linked (commit) worktree: the same resolver the scan uses.
      const evidenceDirectory = join(resolveEvidenceRoot(root), "evidence");
      const hadDirectory = existsSync(evidenceDirectory);
      const before = SCAN_OUTPUTS.map((name) => { const path = join(evidenceDirectory, name); return { path, bytes: existsSync(path) ? readFileSync(path) : null }; });
      const unconfigured = runScan();
      const found = unconfigured.status !== 0 ? gitleaksFindings(evidenceDirectory) : { count: 0 };
      if (found.count > 0) { console.error(secretFindingRefusal(found)); return 1; }
      for (const { path, bytes } of before) { if (bytes === null) rmSync(path, { force: true }); else writeFileSync(path, bytes); }
      if (!hadDirectory) { try { rmdirSync(evidenceDirectory); } catch { /* not empty: something else wrote there, it stays */ } }
    }
    console.log("security close chain: not applicable -- the security gate is not configured for this project (no manifest, no gate, or mode off)");
    return 0;
  }
  const scan = runScan();
  const found = scan.status !== 0 ? gitleaksFindings(join(resolveEvidenceRoot(root), "evidence")) : { count: 0 };
  if (found.count > 0) { console.error(secretFindingRefusal(found)); return 1; }
  if (scan.status !== 0 && scan.status !== 1) return 1; // 1 is the scan's own warn-mode exit, which the gate mode already decided (a gitleaks finding is refused above)
  const critical = isCriticalStakes(readCalibrationStakes(root));
  if (!critical && declared.length === 0) return 0;
  let scanners = null;
  try { scanners = JSON.parse(readFileSync(join(root, "evidence", "security-latest.json"), "utf8")).scanners; } catch { /* unreadable evidence: every configured element is not executed */ }
  // Candidate 21h: the critical reading (a skipped license-check did not run) and the named exceptions, the same as the close gate. The scan
  // above already printed each applied exception in its "Security close status" lines.
  const exceptions = critical ? readScannerExceptions(root) : null;
  const refused = requiredCapabilityRefusals({ scanners, declared, exceptions });
  const declaredElements = new Set(declared.map((capability) => SECURITY_CAPABILITY_ELEMENT[capability])); // already refused above, by the declaration's own code
  const notExecuted = critical ? unexcusedNotExecuted(elementsOfCompletedScan(scanners, { critical: true, exceptions })).filter((entry) => !declaredElements.has(entry.element)) : [];
  for (const line of refused) console.error(line);
  for (const entry of notExecuted) console.error(scannerNotExecutedRefusal(entry.element, "this Verify run", { rejected: exceptions.rejected }));
  return refused.length + notExecuted.length === 0 ? 0 : 1;
}

// The consumer adapter contract (lib/consumer-verify.mjs CONSUMER_VERIFY_ADAPTER): `runConsumerVerifyCheck(check, ...args)`.
export function runConsumerVerifyCheck(check) {
  if (check !== "security") { console.error(`unknown security Verify check: ${check}`); return 1; }
  try { return runSecurityCloseCheck(process.cwd()); } catch (error) { console.error(error.message); return 1; }
}
