// SPDX-License-Identifier: SUL-1.0
// Guard module "session-cleanup-recovery-support-3" (layer 2), split out of session-cleanup-recovery.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { isAbsolute, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { bindOnboardingSessionCleanup, quarantineClosedPrivateCleanupReleaseReceipt, readOnboardingSessionCleanupBinding, recordClosedOnboardingSessionCleanupRelease } from "./onboarding-continuity.mjs";
import { inspectSessionRetirement, inspectExternallyArchivedSession, listActiveSessionDescriptors, loadSessionDescriptor, retireExternallyArchivedSession, retireSessionDescriptor } from "./worktree-lifecycle.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus } from "./successful-spawn.mjs";
import { canonicalJson, digest, recoveryBinding, releaseLostSessionCleanupBinding } from "./session-cleanup-lost-binding.mjs";
import { DEFAULT_SCRIPT, SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA, SHA256, applyCompositeSessionCleanupRecovery, backupBeforeMutation, backupExternalRetirementManifest, backupOnboardingPrivateState, compositePlanFromJournal, defaultProcessAlive, defaultProcessIdentity, fail, isObject, readCompositeJournal, recoveryJournalPaths, safePrivateFile, securePrivateDirectory, writeAtomicPrivate } from "./session-cleanup-recovery-support-1.mjs";
import { SAFE_SCRATCH_SESSION_ID, SCRATCH_DESCRIPTOR_SCHEMA, planSessionCleanupRecovery } from "./session-cleanup-recovery-support-2.mjs";

export function applySessionCleanupRecovery({
  rootDir,
  expectedPlanSha256,
  activate = false,
  scriptPath = DEFAULT_SCRIPT,
  deps = {},
} = {}) {
  if (activate !== true) {
    fail("WT-SESSION-RECOVERY-ACTIVATION", "cleanup recovery requires explicit activation");
  }
  const readBinding = deps.readOnboardingSessionCleanupBindingFn
    ?? readOnboardingSessionCleanupBinding;
  const before = readBinding({ rootDir });
  if (new Set(["released", "closed-unbound"]).has(before.status)
    && SHA256.test(expectedPlanSha256 ?? "")
    && before.releasePlanSha256 === expectedPlanSha256) {
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "recovered",
      root: before.root,
      planSha256: expectedPlanSha256,
      stateSha256: before.stateSha256,
      revision: before.revision,
      mutated: false,
    };
  }
  let journalPlan = null;
  if (SHA256.test(expectedPlanSha256 ?? "")) {
    const paths = recoveryJournalPaths(before.root, expectedPlanSha256, deps, { create: false });
    if (existsSync(paths.journal)) {
      journalPlan = compositePlanFromJournal(
        readCompositeJournal(paths.journal, expectedPlanSha256, {
          platform: deps.platform ?? process.platform,
          assessWindowsPrivatePathFn: deps.assessWindowsPrivatePathFn ?? assessWindowsPrivatePath,
        }),
      );
    }
  }
  const plan = journalPlan
    ?? planSessionCleanupRecovery({ rootDir, scriptPath, deps });
  if (plan.status !== "ready"
    || !SHA256.test(expectedPlanSha256 ?? "")
    || plan.planSha256 !== expectedPlanSha256
    || digest(recoveryBinding(plan)) !== expectedPlanSha256) {
    fail("WT-SESSION-RECOVERY-PLAN", "cleanup recovery plan digest does not match");
  }
  if (plan.recovery === "quarantine-private-receipt") {
    backupOnboardingPrivateState(plan.root, deps);
    const quarantine = deps.quarantineClosedPrivateCleanupReleaseReceiptFn
      ?? quarantineClosedPrivateCleanupReleaseReceipt;
    const result = quarantine({
      rootDir: plan.root,
      expectedStateSha256: plan.stateSha256,
      expectedReceiptSha256: plan.privateReceiptRecoverySha256,
      recoveryPlanSha256: plan.planSha256,
      deps: { spawn: deps.spawn, now: deps.now },
    });
    if (result.status !== "closed-unbound" || result.sessionCleanup !== null) {
      fail("WT-SESSION-RECOVERY-READBACK", "private cleanup receipt recovery did not converge");
    }
    const readback = readBinding({ rootDir: plan.root });
    if (readback.status !== "closed-unbound"
      || readback.releasePlanSha256 !== plan.planSha256) {
      fail("WT-SESSION-RECOVERY-READBACK", "private cleanup receipt recovery readback is invalid");
    }
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "recovered",
      root: plan.root,
      planSha256: plan.planSha256,
      stateSha256: result.stateSha256,
      revision: result.revision,
      mutated: result.mutated,
    };
  }
  if (plan.recovery === "bind-orphan") {
    const loadDescriptor = deps.loadSessionDescriptorFn ?? loadSessionDescriptor;
    const bind = deps.bindOnboardingSessionCleanupFn ?? bindOnboardingSessionCleanup;
    const descriptor = loadDescriptor(plan.root, plan.sessionCleanup.sessionId, {
      expectedDescriptorSha256: plan.sessionCleanup.descriptorSha256,
    });
    backupOnboardingPrivateState(plan.root, deps);
    const result = bind({
      rootDir: plan.root,
      expectedStateSha256: plan.stateSha256,
      expectedRevision: plan.revision,
      sessionCleanup: {
        sessionId: descriptor.sessionId,
        descriptorSha256: descriptor.descriptorSha256,
      },
    });
    if (!new Set(["bound", "reused"]).has(result.status)
      || result.sessionCleanup.sessionId !== plan.sessionCleanup.sessionId
      || result.sessionCleanup.descriptorSha256 !== plan.sessionCleanup.descriptorSha256) {
      fail("WT-SESSION-RECOVERY-READBACK", "cleanup recovery did not bind the exact active descriptor");
    }
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "rebound",
      root: plan.root,
      planSha256: plan.planSha256,
      stateSha256: result.stateSha256,
      revision: result.revision,
    };
  }
  if (plan.recovery === "retire-orphans-release-lost-binding") {
    return applyCompositeSessionCleanupRecovery({
      plan,
      expectedPlanSha256,
      scriptPath,
      deps,
    });
  }
  if (new Set([
    "retire-orphans",
    "retire-externally-archived-orphans",
    "retire-mixed-orphans",
  ]).has(plan.recovery)) {
    const inspectRetirement = deps.inspectSessionRetirementFn
      ?? inspectSessionRetirement;
    const loadDescriptor = deps.loadSessionDescriptorFn ?? loadSessionDescriptor;
    const retireDescriptor = deps.retireSessionDescriptorFn
      ?? retireSessionDescriptor;
    const listDescriptors = deps.listActiveSessionDescriptorsFn
      ?? listActiveSessionDescriptors;
    const inspectExternal = deps.inspectExternallyArchivedSessionFn
      ?? inspectExternallyArchivedSession;
    const retireExternal = deps.retireExternallyArchivedSessionFn
      ?? retireExternallyArchivedSession;
    const externalById = new Map((plan.externalRetirements ?? []).map((entry) => [entry.sessionId, entry]));
    const prepared = plan.orphanDescriptors.map((expected) => {
      const observed = inspectRetirement(plan.root, expected.sessionId, {
        expectedDescriptorSha256: expected.descriptorSha256,
      });
      const requiresExternalRetirement = plan.recovery === "retire-externally-archived-orphans"
        || (plan.recovery === "retire-mixed-orphans" && externalById.has(expected.sessionId));
      const expectedRetirementStatus = requiresExternalRetirement
        ? "cleanup-required" : "retirable";
      if (observed.status !== expectedRetirementStatus
        || observed.ownerStatus !== expected.ownerStatus
        || observed.descriptorSha256 !== expected.descriptorSha256) {
        fail("WT-SESSION-RECOVERY-PLAN", "orphan descriptor retirement binding changed");
      }
      return loadDescriptor(plan.root, expected.sessionId, {
        expectedDescriptorSha256: expected.descriptorSha256,
      });
    });
    for (const descriptor of prepared) {
      backupBeforeMutation(plan.root, deps, `session-descriptor.${descriptor.sessionId}`, descriptor.path);
      const requiresExternalRetirement = plan.recovery === "retire-externally-archived-orphans"
        || (plan.recovery === "retire-mixed-orphans" && externalById.has(descriptor.sessionId));
      if (requiresExternalRetirement) {
        const expected = externalById.get(descriptor.sessionId);
        if (!expected || expected.descriptorSha256 !== descriptor.descriptorSha256) {
          fail("WT-SESSION-RECOVERY-PLAN", "external retirement descriptor binding changed");
        }
        const observed = inspectExternal(plan.root, descriptor.sessionId, {
          expectedDescriptorSha256: descriptor.descriptorSha256,
        });
        if (observed.status !== "ready"
          || observed.ownerStatus !== expected.ownerStatus
          || observed.manifestSha256 !== expected.manifestSha256
          || canonicalJson(observed.resources) !== canonicalJson(expected.resources)) {
          fail("WT-SESSION-RECOVERY-PLAN", "external retirement proof changed since planning");
        }
        backupExternalRetirementManifest(plan.root, deps, descriptor.sessionId);
        retireExternal(plan.root, {
          sessionId: descriptor.sessionId,
          descriptorSha256: descriptor.descriptorSha256,
          ownerNonce: descriptor.ownerNonce,
          expectedManifestSha256: expected.manifestSha256,
        });
      }
      retireDescriptor(plan.root, {
        sessionId: descriptor.sessionId,
        descriptorSha256: descriptor.descriptorSha256,
        ownerNonce: descriptor.ownerNonce,
      });
    }
    if (listDescriptors(plan.root).length !== 0) {
      fail("WT-SESSION-RECOVERY-READBACK", "orphan descriptor retirement did not clear the exact active set");
    }
    const readback = readBinding({ rootDir: plan.root });
    const expectedStatuses = new Set(["unbound", "closed-unbound", "design-unbound"]);
    if (!expectedStatuses.has(plan.expectedBindingStatus)
      || readback.status !== plan.expectedBindingStatus
      || readback.stateSha256 !== plan.stateSha256
      || readback.revision !== plan.revision
    ) {
      fail("WT-SESSION-RECOVERY-READBACK", "orphan descriptor retirement changed continuity authority");
    }
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "retired",
      root: plan.root,
      planSha256: plan.planSha256,
      stateSha256: readback.stateSha256,
      revision: readback.revision,
      retiredDescriptorCount: prepared.length,
      externallyArchivedDescriptorCount: ["retire-externally-archived-orphans", "retire-mixed-orphans"].includes(plan.recovery)
        ? externalById.size : 0,
    };
  }
  if (plan.recovery === "release-closed-feature") {
    backupOnboardingPrivateState(plan.root, deps);
    const recordRelease = deps.recordClosedOnboardingSessionCleanupReleaseFn
      ?? recordClosedOnboardingSessionCleanupRelease;
    const result = recordRelease({
      rootDir: plan.root,
      expectedStateSha256: plan.stateSha256,
      releaseProof: plan.releaseProof,
      closureReceiptSha256: plan.closure.receiptSha256,
      recoveryPlanSha256: plan.planSha256,
      coordinatorCloseSha256: plan.coordinatorCloseSha256 ?? null,
      privateReceiptRecoverySha256: plan.privateReceiptRecoverySha256 ?? null,
      deps: {
        spawn: deps.spawn,
        afterReceiptWrite: deps.afterPrivateReleaseReceiptWrite,
        afterBindingUnlink: deps.afterPrivateReleaseBindingUnlink,
      },
    });
    if (!new Set(["released", "closed-unbound"]).has(result.status) || result.sessionCleanup !== null) {
      fail("WT-SESSION-RECOVERY-READBACK", "closed cleanup recovery did not record the exact release");
    }
    const readback = readBinding({ rootDir: plan.root });
    if (readback.status !== plan.expectedBindingStatus) {
      fail("WT-SESSION-RECOVERY-READBACK", "closed cleanup release readback is invalid");
    }
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "recovered",
      root: plan.root,
      planSha256: plan.planSha256,
      stateSha256: result.stateSha256,
      revision: result.revision,
      mutated: result.mutated,
    };
  }
  if (plan.recovery !== "release-lost-binding") {
    fail("WT-SESSION-RECOVERY-PLAN", "cleanup recovery plan mode is invalid");
  }
  backupOnboardingPrivateState(plan.root, deps);
  const result = deps.releaseOnboardingSessionCleanupFn ? deps.releaseOnboardingSessionCleanupFn({
    rootDir: plan.root,
    expectedStateSha256: plan.stateSha256,
    expectedRevision: plan.revision,
    sessionCleanup: plan.sessionCleanup,
  }) : releaseLostSessionCleanupBinding({ plan, expectedPlanSha256, activate: true, scriptPath, deps });
  if (result.status !== "released" || result.sessionCleanup !== null) {
    fail("WT-SESSION-RECOVERY-READBACK", "cleanup recovery did not release the exact State handle");
  }
  return {
    schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
    status: "recovered",
    root: plan.root,
    planSha256: plan.planSha256,
    stateSha256: result.stateSha256,
    revision: result.revision,
  };
}

const SAFE_SCRATCH_DIR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;

function scratchDescriptorDirectory(root, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0])) {
    fail("WT-SCRATCH-DESCRIPTOR", "Git common directory is unavailable");
  }
  const raw = String(result.stdout ?? "").trim();
  const common = realpathSync(isAbsolute(raw) ? raw : resolve(root, raw));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SCRATCH-DESCRIPTOR", "Git common directory is unsafe");
  }
  const directory = join(common, "agent-pipeline", "scratch-descriptors");
  const security = {
    platform: deps.platform ?? process.platform,
    assessWindowsPrivatePathFn: deps.assessWindowsPrivatePathFn ?? assessWindowsPrivatePath,
    hardenWindowsPrivateDirectoryFn: deps.hardenWindowsPrivateDirectoryFn ?? hardenWindowsPrivateDirectory,
  };
  securePrivateDirectory(directory, security);
  return { directory, security };
}

function physicalScratchRoot(root) {
  const scratchRoot = resolve(root, "scratch");
  mkdirSync(scratchRoot, { recursive: true });
  const info = lstatSync(scratchRoot);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SCRATCH-ROOT", "scratch/ is not a plain directory");
  }
  const physical = realpathSync(scratchRoot);
  if (physical !== scratchRoot) {
    fail("WT-SCRATCH-ROOT", "scratch/ resolves through a symlink");
  }
  return physical;
}

function scratchDescriptorPath(descriptorDirectory, sessionId) {
  return join(descriptorDirectory, `${sessionId}.json`);
}

function validateScratchDescriptor(value, sessionId) {
  const keys = Object.keys(value ?? {}).sort();
  const expected = ["boundAt", "pid", "processIdentity", "schema", "scratchRelativePath", "sessionId"].sort();
  if (!isObject(value)
    || keys.length !== expected.length
    || !keys.every((key, index) => key === expected[index])
    || value.schema !== SCRATCH_DESCRIPTOR_SCHEMA
    || value.sessionId !== sessionId
    || !SAFE_SCRATCH_SESSION_ID.test(value.sessionId)
    || typeof value.scratchRelativePath !== "string"
    || !value.scratchRelativePath.startsWith("scratch/")
    || !SAFE_SCRATCH_DIR_NAME.test(value.scratchRelativePath.slice("scratch/".length))
    || !Number.isSafeInteger(value.pid) || value.pid < 1
    || !(value.processIdentity === null || /^[a-f0-9-]{36}:[0-9]+$/iu.test(value.processIdentity))
    || typeof value.boundAt !== "string" || value.boundAt === "") {
    fail("WT-SCRATCH-DESCRIPTOR", "scratch descriptor is invalid");
  }
  return value;
}

function removeClaimedScratchDirectory(scratchRoot, descriptor) {
  const dirName = descriptor.scratchRelativePath.slice("scratch/".length);
  const claimed = join(scratchRoot, dirName);
  if (!existsSync(claimed)) return;
  const info = lstatSync(claimed);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    fail("WT-SCRATCH-DESCRIPTOR", "claimed scratch path is not a plain directory");
  }
  if (dirname(claimed) !== scratchRoot) {
    fail("WT-SCRATCH-DESCRIPTOR", "claimed scratch path is not a direct child of scratch/");
  }
  rmSync(claimed, { recursive: true, force: false });
}

/**
 * Bind this session's own scratch subdirectory. Idempotent: a session that
 * calls this twice (e.g. a resumed bootstrap) gets back its own already-bound
 * directory rather than a second one. The directory name carries a
 * cryptographically random suffix so two sessions started at once cannot
 * collide without coordinating with each other; `mkdirSync` without
 * `recursive` makes the filesystem itself the collision judge -- on EEXIST
 * this draws a fresh suffix and retries rather than ever adopting a
 * directory it did not create.
 */
export function bindScratchDescriptor({ rootDir, sessionId, deps = {} } = {}) {
  if (typeof sessionId !== "string" || !SAFE_SCRATCH_SESSION_ID.test(sessionId)) {
    fail("WT-SCRATCH-DESCRIPTOR", "session ID is unsafe");
  }
  const root = realpathSync(resolve(rootDir));
  const scratchRoot = physicalScratchRoot(root);
  const { directory: descriptorDirectory, security } = scratchDescriptorDirectory(root, deps);
  const descriptorPath = scratchDescriptorPath(descriptorDirectory, sessionId);
  const now = (deps.now ?? (() => new Date()))();
  const pid = (deps.pidFn ?? (() => process.pid))();
  const processIdentity = (deps.processIdentityFn ?? defaultProcessIdentity)(pid);
  if (existsSync(descriptorPath)) {
    safePrivateFile(descriptorPath, security);
    const existing = validateScratchDescriptor(JSON.parse(readFileSync(descriptorPath, "utf8")), sessionId);
    const existingAbsolute = join(scratchRoot, existing.scratchRelativePath.slice("scratch/".length));
    if (existsSync(existingAbsolute)) {
      const info = lstatSync(existingAbsolute);
      if (!info.isDirectory() || info.isSymbolicLink()) fail("WT-SCRATCH-DESCRIPTOR", "bound scratch directory is unsafe");
      if (scratchAnchorAlive(existing, deps) !== false) {
        return { status: "reused", scratchRelativePath: existing.scratchRelativePath, descriptorPath };
      }
      // D54: the session is binding, so it is alive; only its recorded anchor has gone. Re-anchor in place.
      const reanchored = validateScratchDescriptor({ ...existing, pid, processIdentity }, sessionId);
      writeAtomicPrivate(descriptorPath, Buffer.from(`${JSON.stringify(reanchored)}\n`, "utf8"), security);
      return { status: "reanchored", scratchRelativePath: existing.scratchRelativePath, descriptorPath };
    }
    // D54: an earlier sweep retired the claimed directory; a fresh bind below replaces the descriptor.
    unlinkSync(descriptorPath);
  }
  const randomHex = deps.randomHexFn ?? (() => randomBytes(4).toString("hex"));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const dirName = `${sessionId}-${randomHex()}`;
    if (!SAFE_SCRATCH_DIR_NAME.test(dirName)) continue;
    const candidate = join(scratchRoot, dirName);
    try {
      mkdirSync(candidate);
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
    const descriptor = validateScratchDescriptor({
      schema: SCRATCH_DESCRIPTOR_SCHEMA,
      sessionId,
      scratchRelativePath: `scratch/${dirName}`,
      boundAt: now.toISOString(),
      pid,
      processIdentity,
    }, sessionId);
    writeAtomicPrivate(descriptorPath, Buffer.from(`${JSON.stringify(descriptor)}\n`, "utf8"), security);
    return { status: "bound", scratchRelativePath: descriptor.scratchRelativePath, descriptorPath };
  }
  fail("WT-SCRATCH-DESCRIPTOR", "scratch directory name could not be allocated");
}

/**
 * One session's scratch binding for the repair CLI (D54): `bound`, `dead-anchor` (a bind
 * re-anchors it), `directory-missing` (a bind replaces it), `unbound`, or `invalid`. It changes
 * no descriptor and no scratch directory.
 */
export function inspectScratchBinding({ rootDir, sessionId, deps = {} } = {}) {
  if (typeof sessionId !== "string" || !SAFE_SCRATCH_SESSION_ID.test(sessionId)) return { status: "invalid", scratchRelativePath: null };
  const root = realpathSync(resolve(rootDir));
  const { directory, security } = scratchDescriptorDirectory(root, deps);
  const descriptorPath = scratchDescriptorPath(directory, sessionId);
  if (!existsSync(descriptorPath)) return { status: "unbound", scratchRelativePath: null };
  let descriptor;
  try {
    safePrivateFile(descriptorPath, security);
    descriptor = validateScratchDescriptor(JSON.parse(readFileSync(descriptorPath, "utf8")), sessionId);
  } catch {
    return { status: "invalid", scratchRelativePath: null };
  }
  const scratchRelativePath = descriptor.scratchRelativePath;
  if (!existsSync(resolve(root, scratchRelativePath))) return { status: "directory-missing", scratchRelativePath };
  return { status: scratchAnchorAlive(descriptor, deps) === false ? "dead-anchor" : "bound", scratchRelativePath };
}

/**
 * Release this session's own scratch directory at session close. Deletes
 * ONLY the exact path this session's own descriptor claims -- never a glob,
 * never the whole `scratch/` root.
 */
export function releaseScratchDescriptor({ rootDir, sessionId, deps = {} } = {}) {
  if (typeof sessionId !== "string" || !SAFE_SCRATCH_SESSION_ID.test(sessionId)) {
    fail("WT-SCRATCH-DESCRIPTOR", "session ID is unsafe");
  }
  const root = realpathSync(resolve(rootDir));
  const scratchRoot = physicalScratchRoot(root);
  const { directory: descriptorDirectory, security } = scratchDescriptorDirectory(root, deps);
  const descriptorPath = scratchDescriptorPath(descriptorDirectory, sessionId);
  if (!existsSync(descriptorPath)) return { status: "not-bound" };
  safePrivateFile(descriptorPath, security);
  const descriptor = validateScratchDescriptor(JSON.parse(readFileSync(descriptorPath, "utf8")), sessionId);
  removeClaimedScratchDirectory(scratchRoot, descriptor);
  unlinkSync(descriptorPath);
  return { status: "released", scratchRelativePath: descriptor.scratchRelativePath };
}

/**
 * Read-only inspection of every bound scratch descriptor plus a liveness
 * verdict for each, reusing the exact same pid+processIdentity check
 * acquireCompositeLock already uses to distinguish a live owner from a
 * crashed one (PID reuse defeats a bare `process.kill(pid, 0)` check; the
 * recorded boot_id+start-ticks identity does not).
 */
function scratchAnchorAlive(descriptor, deps) {
  const processIdentity = (deps.processIdentityFn ?? defaultProcessIdentity)(descriptor.pid);
  const reusedPid = descriptor.processIdentity !== null
    && processIdentity !== null
    && processIdentity !== descriptor.processIdentity;
  return reusedPid ? false : (deps.isProcessAliveFn ?? defaultProcessAlive)(descriptor.pid);
}

/**
 * `currentSessionId` names the session running this plan. Its own descriptor is reported
 * `current` and never `orphan`: the session is alive whatever its recorded anchor says (D54).
 */
export function planOrphanScratchRetirement({ rootDir, deps = {}, currentSessionId = null } = {}) {
  const root = realpathSync(resolve(rootDir));
  const { directory: descriptorDirectory, security } = scratchDescriptorDirectory(root, deps);
  const names = existsSync(descriptorDirectory)
    ? readdirSync(descriptorDirectory).filter((name) => name.endsWith(".json"))
    : [];
  const entries = [];
  for (const name of names) {
    const sessionId = name.slice(0, -".json".length);
    if (!SAFE_SCRATCH_SESSION_ID.test(sessionId)) continue;
    const descriptorPath = join(descriptorDirectory, name);
    let descriptor;
    try {
      safePrivateFile(descriptorPath, security);
      descriptor = validateScratchDescriptor(JSON.parse(readFileSync(descriptorPath, "utf8")), sessionId);
    } catch {
      entries.push({ sessionId, descriptorPath, status: "invalid" });
      continue;
    }
    entries.push({
      sessionId,
      descriptorPath,
      scratchRelativePath: descriptor.scratchRelativePath,
      status: sessionId === currentSessionId ? "current" : scratchAnchorAlive(descriptor, deps) === false ? "orphan" : "active",
    });
  }
  return entries;
}

/**
 * Retire every verified-orphaned scratch descriptor found by
 * planOrphanScratchRetirement -- called on a LATER bootstrap, never inline in
 * the crashed session itself, and never a wholesale clear of `scratch/`.
 * Immediately before deleting, each descriptor is re-read and re-validated
 * unchanged (defends against a race with a concurrent legitimate rebind of
 * the same session ID); a descriptor that no longer matches is retained
 * rather than forced.
 */
export function retireOrphanScratchDescriptors({ rootDir, deps = {}, currentSessionId = null } = {}) {
  const root = realpathSync(resolve(rootDir));
  const scratchRoot = physicalScratchRoot(root);
  const { security } = scratchDescriptorDirectory(root, deps);
  const plan = planOrphanScratchRetirement({ rootDir, deps, currentSessionId });
  let retired = 0;
  const retained = [];
  for (const entry of plan) {
    if (entry.status !== "orphan") {
      retained.push(entry);
      continue;
    }
    let descriptor;
    try {
      safePrivateFile(entry.descriptorPath, security);
      descriptor = validateScratchDescriptor(
        JSON.parse(readFileSync(entry.descriptorPath, "utf8")),
        entry.sessionId,
      );
    } catch {
      retained.push({ ...entry, status: "invalid" });
      continue;
    }
    if (descriptor.scratchRelativePath !== entry.scratchRelativePath) {
      retained.push({ ...entry, status: "changed" });
      continue;
    }
    removeClaimedScratchDirectory(scratchRoot, descriptor);
    try { unlinkSync(entry.descriptorPath); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    retired += 1;
  }
  return { retiredCount: retired, retained };
}

const SAFE_WORKTREE_DIR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/**
 * Read-only: which absolute paths `git worktree list --porcelain` currently reports for
 * `root`'s repository, resolved through realpathSync so a symlinked or differently-cased
 * mount matches the same directory this sweep inspects on disk. `null` on any command
 * failure -- callers MUST fail closed on `null` (never treat "the list command broke" as
 * "git knows about nothing"), exactly the same discipline `recoveryJournalPaths` already
 * applies to its own `git rev-parse --git-common-dir` call.
 */
/**
 * Shared low-level spawn: raw `git worktree list --porcelain` stdout for `root`'s repository, or
 * `null` on any command failure. Both `listRegisteredGitWorktrees` (orphan-directory sweep,
 * unchanged below) and `planRegisteredWorktreeRetirement` (registered-worktree retirement,
 * further below) parse this same raw text independently -- extracting the SPAWN call as the one
 * shared helper, deliberately NOT a shared parser, keeps each branch's own admission logic
 * untouched by the other's needs.
 */
export function spawnWorktreeListPorcelain(root, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["worktree", "list", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0]) || typeof result.stdout !== "string") return null;
  return result.stdout;
}

function listRegisteredGitWorktrees(root, deps) {
  const stdout = spawnWorktreeListPorcelain(root, deps);
  if (stdout === null) return null;
  const registered = new Set();
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const raw = line.slice("worktree ".length).trim();
    if (raw === "") continue;
    try { registered.add(realpathSync(raw)); } catch { /* the path no longer exists; not a live match either way */ }
  }
  return registered;
}

/**
 * Reads a worktree checkout's own `.git` FILE (never a directory -- that is a separate
 * clone, not a worktree remnant) and returns its recorded `gitdir:` target, resolved to an
 * absolute path. `null` on anything that does not look like a genuine worktree pointer file.
 */
export function readWorktreeGitdirTarget(gitFilePath, worktreeDirectory) {
  let content;
  try { content = readFileSync(gitFilePath, "utf8"); } catch { return null; }
  const match = /^gitdir:\s*(.+)$/mu.exec(content);
  if (!match) return null;
  const target = match[1].trim();
  if (target === "") return null;
  return isAbsolute(target) ? target : resolve(worktreeDirectory, target);
}

/**
 * Read-only inspection of every directory directly under `.claude/worktrees/` (the Agent
 * tool / Workflow `agent()` worktree-isolation convention -- CLAUDE.md's own worktree
 * self-heal note; NOT the `.git/agent-pipeline/**` administrative registry
 * `worktree-lifecycle.mjs` owns, which this function never reads or touches). NEVER creates
 * `.claude/worktrees/` -- absence reads as "nothing to sweep", exactly like
 * `runBootstrapScratchLifecycle`'s own "no pre-existing scratch/, no sweep" rule, so a
 * project that has never used worktree isolation is never dirtied by this check.
 *
 * A directory is "orphan" -- the ONLY status `retireOrphanWorktreeDirectories` will ever
 * remove -- when ALL of the following hold, checked in order, each one fail-closed to a
 * non-"orphan" status on any doubt:
 *   1. Its name is safe and it is a plain direct-child directory of `.claude/worktrees/`,
 *      never a symlink.
 *   2. `git worktree list --porcelain` (from THIS repository root) does not report it -- the
 *      AC-3 hard rule inverted: a worktree git still knows about is NEVER a candidate,
 *      regardless of age. A `null` (list command failed) fails every entry closed to
 *      "unknown-git-worktree-list-unavailable", never to "orphan".
 *   3. It actually carries the fingerprint of a genuine worktree checkout: a `.git` FILE
 *      (not a directory -- a full clone is a different, more dangerous thing to touch and is
 *      always left alone) containing a `gitdir:` pointer. A directory the write-path
 *      allowlist merely permitted an agent to `mkdir -p` for unrelated scratch-like use, with
 *      no such file, is never a candidate -- it was never a worktree in the first place.
 *   4. The `.git` file's own recorded `gitdir:` target no longer exists on disk -- git's own
 *      administrative record for it is confirmed gone, not merely absent from one `list`
 *      invocation that might itself be racing a legitimate, in-progress `git worktree add`.
 * Any directory failing one of these is reported with an explicit non-"orphan" status and is
 * therefore always retained by the caller below -- ambiguity always resolves to leaving the
 * directory alone (AC-2).
 */
export function planOrphanWorktreeDirectories({ rootDir, deps = {} } = {}) {
  const root = realpathSync(resolve(rootDir));
  const worktreesRoot = resolve(root, ".claude", "worktrees");
  if (!existsSync(worktreesRoot)) return [];
  const rootInfo = lstatSync(worktreesRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    fail("WT-WORKTREE-SWEEP", ".claude/worktrees is not a plain directory");
  }
  const registered = listRegisteredGitWorktrees(root, deps);
  const entries = [];
  for (const name of readdirSync(worktreesRoot).sort()) {
    if (!SAFE_WORKTREE_DIR_NAME.test(name)) {
      entries.push({ name, status: "skipped-unsafe-name" });
      continue;
    }
    const candidate = join(worktreesRoot, name);
    let candidateInfo;
    try { candidateInfo = lstatSync(candidate); } catch { continue; }
    if (!candidateInfo.isDirectory() || candidateInfo.isSymbolicLink() || dirname(candidate) !== worktreesRoot) {
      entries.push({ name, status: "skipped-not-plain-directory" });
      continue;
    }
    if (registered === null) {
      entries.push({ name, status: "unknown-git-worktree-list-unavailable" });
      continue;
    }
    let realCandidate;
    try { realCandidate = realpathSync(candidate); } catch { entries.push({ name, status: "unknown" }); continue; }
    if (registered.has(realCandidate)) {
      entries.push({ name, status: "active-registered" });
      continue;
    }
    const gitFile = join(candidate, ".git");
    let gitFileInfo;
    try { gitFileInfo = lstatSync(gitFile); } catch { entries.push({ name, status: "not-a-worktree-checkout" }); continue; }
    if (!gitFileInfo.isFile() || gitFileInfo.isSymbolicLink()) {
      entries.push({ name, status: "not-a-worktree-checkout" });
      continue;
    }
    const gitdirTarget = readWorktreeGitdirTarget(gitFile, candidate);
    if (gitdirTarget === null) {
      entries.push({ name, status: "unknown" });
      continue;
    }
    entries.push({
      name,
      status: existsSync(gitdirTarget) ? "unknown" : "orphan",
      path: candidate,
    });
  }
  return entries;
}

/**
 * Retire every verified-orphaned worktree directory found by planOrphanWorktreeDirectories.
 * Mirrors retireOrphanScratchDescriptors's own discipline exactly: never a wholesale clear of
 * `.claude/worktrees/`, and every candidate is re-checked against a FRESH
 * `git worktree list --porcelain` immediately before deletion (defends against a race with a
 * concurrent, legitimate `git worktree add` landing between the plan and this call).
 */
export function retireOrphanWorktreeDirectories({ rootDir, deps = {} } = {}) {
  const root = realpathSync(resolve(rootDir));
  const worktreesRoot = resolve(root, ".claude", "worktrees");
  const plan = planOrphanWorktreeDirectories({ rootDir, deps });
  let retired = 0;
  const retained = [];
  for (const entry of plan) {
    if (entry.status !== "orphan") {
      retained.push(entry);
      continue;
    }
    const candidate = join(worktreesRoot, entry.name);
    let info;
    try { info = lstatSync(candidate); } catch { retained.push({ ...entry, status: "changed" }); continue; }
    if (!info.isDirectory() || info.isSymbolicLink() || dirname(candidate) !== worktreesRoot) {
      retained.push({ ...entry, status: "changed" });
      continue;
    }
    const registered = listRegisteredGitWorktrees(root, deps);
    if (registered === null) {
      retained.push({ ...entry, status: "unknown-git-worktree-list-unavailable" });
      continue;
    }
    let realCandidate;
    try { realCandidate = realpathSync(candidate); } catch { retained.push({ ...entry, status: "changed" }); continue; }
    if (registered.has(realCandidate)) {
      retained.push({ ...entry, status: "active-registered" });
      continue;
    }
    rmSync(candidate, { recursive: true, force: false });
    retired += 1;
  }
  return { retiredCount: retired, retained };
}
