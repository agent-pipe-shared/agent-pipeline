#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * check-clone-provisioning.mjs — check machine-local state provisioning in a fresh or existing clone.
 * The implementation lives in ../lib/check-clone-provisioning-core.mjs; this script keeps the command line and re-exports its names.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { checkCloneProvisioning } from "../lib/check-clone-provisioning-core.mjs";
export { CLONE_PROVISIONING_REPORT_SCHEMA, MANDATORY_HOOK_IDS, NON_GATING_INSTALLED_HOOK_IDS, assessMandatoryHookReadiness, applyMandatoryHookGate, projectHookProvisioning, assessPushHookBackstop, checkCloneProvisioning } from "../lib/check-clone-provisioning-core.mjs";

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  let root = process.cwd();
  let check = false;
  let json = false;

  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === "--root" && i + 1 < process.argv.length) {
      root = resolve(process.argv[++i]);
    } else if (arg === "--check") {
      check = true;
    } else if (arg === "--json") {
      json = true;
    }
  }

  const report = checkCloneProvisioning(root);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Clone provisioning status: ${report.status}`);
    for (const c of report.checks) {
      console.log(`  - [${c.status}] ${c.id} (${c.path})${c.repairAction ? ` -> repair: ${c.repairAction}` : ""}`);
    }
  }

  if (check && report.status !== "ready") {
    process.exit(2);
  }
  process.exit(0);
}
