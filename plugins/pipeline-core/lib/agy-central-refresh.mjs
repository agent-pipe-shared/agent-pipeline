// SPDX-License-Identifier: SUL-1.0
// Host-boundary orchestrator: publish the per-user central agy snapshot, retire workspace Pipeline
// registrations, then refresh the agy managed copy from the snapshot through the real refresh host.
// Library only; callers (installer source kind, update verb) are wired in a later slice.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { publishAgySnapshot } from './agy-central-snapshot.mjs';
import {
  createAntigravityRefreshHost,
  observeAntigravityWorkspaceBindings,
  removeAntigravityWorkspaceRegistration,
  resolveAntigravityCliPath,
} from './antigravity-topology-refresh-host.mjs';

function hostCode(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  return /^ATR-[A-Z-]+$/.test(message) ? message : 'ATR-UNAVAILABLE';
}

export async function installAgyFromCentralSnapshot({
  sourcePluginRoot,
  attestationSourceRoot,
  configRoot,
  workspaceRoot,
  deps,
  cliPath = null,
  runCli,
  allowCliAbsent = false,
  writeInstalledReceipt,
} = {}) {
  // The published snapshot carries the Antigravity runner model lines (agy-central-snapshot.mjs), so Antigravity 1.4.2 validates it.
  // A model value outside the closed table has no snapshot: that is a typed refusal before anything is published or touched.
  let snapshot;
  try { snapshot = publishAgySnapshot({ sourcePluginRoot, attestationSourceRoot, deps }); } catch (error) {
    if (typeof error?.code === 'string' && /^AGV-[A-Z-]+$/.test(error.code)) return { status: 'refused', reason: error.code, snapshot: null, refresh: null };
    throw error;
  }
  const receiptWriter = typeof writeInstalledReceipt === 'function'
    ? (receipt) => writeInstalledReceipt({ ...receipt, attestationSourceRoot })
    : undefined;
  // The host check comes first and mutates nothing: a broken global surface refuses here, with the workspace entry untouched.
  let host;
  try {
    host = createAntigravityRefreshHost({
      configRoot,
      workspaceRoot,
      approvedSourceRoot: snapshot.root,
      scope: 'global',
      globalChangeApproved: true,
      cliPath,
      runCli,
      allowCliAbsent,
      writeInstalledReceipt: receiptWriter,
    });
    const plan = host.prepare();
    if (plan.status !== 'prepared') {
      const refusal = { status: 'refused', reason: plan.reason ?? 'ATR-UNAVAILABLE', ...(plan.guidance ? { guidance: plan.guidance } : {}) };
      return { status: refusal.status, reason: refusal.reason, ...(plan.guidance ? { guidance: plan.guidance } : {}), snapshot, refresh: refusal };
    }
  } catch (error) {
    const refusal = { status: 'refused', reason: hostCode(error) };
    return { status: refusal.status, reason: refusal.reason, snapshot, refresh: refusal };
  }
  // Only after the host check succeeded: retire any workspace Pipeline entry so the host never rebinds one (global entry is intended).
  const bindings = observeAntigravityWorkspaceBindings({ workspaceRoot });
  if (bindings.ownedIndexes.length > 0) {
    const removed = removeAntigravityWorkspaceRegistration({ workspaceRoot, expectedSha256: bindings.sha256 });
    if (removed.status === 'refused') return { status: 'refused', reason: removed.reason, snapshot, refresh: null };
  }
  let refresh;
  try {
    refresh = host.refresh();
  } catch (error) {
    refresh = { status: 'refused', reason: hostCode(error) };
  }
  return { status: refresh.status, reason: refresh.reason ?? null, ...(refresh.guidance ? { guidance: refresh.guidance } : {}), snapshot, refresh };
}

export async function applyAgyCentralSnapshotAfterUpdate({ resolveCliPath = resolveAntigravityCliPath, allowCliAbsent, ...options } = {}) {
  const cliPath = resolveCliPath();
  if (!cliPath) {
    const hasGlobalRegistry = typeof options.configRoot === 'string' && existsSync(join(options.configRoot, 'config', 'plugins.json'));
    if (allowCliAbsent === true || (allowCliAbsent !== false && hasGlobalRegistry)) {
      return installAgyFromCentralSnapshot({ ...options, cliPath: null, allowCliAbsent: true });
    }
    return { status: 'skipped', reason: 'AGY-CLI-ABSENT', snapshot: null, refresh: null };
  }
  return installAgyFromCentralSnapshot({ ...options, cliPath });
}
