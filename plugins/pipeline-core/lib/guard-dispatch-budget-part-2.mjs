// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-dispatch-budget-part-2" (layer 1), split out of guard-dispatch-budget.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { counterLockOwnerState, counterLockRecoveryErrorResult, publishCounterLock, readStableCounterLock, releaseDispatchBudgetCounterLock, sameCounterLockIdentity } from "./guard-dispatch-budget-part-1.mjs";

export function acquireDispatchBudgetCounterLock(path, dependencies = {}) {
  const mkdirSyncFn = dependencies.mkdirSyncFn ?? mkdirSync;
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const renameSyncFn = dependencies.renameSyncFn ?? renameSync;
  const unlinkSyncFn = dependencies.unlinkSyncFn ?? unlinkSync;
  mkdirSyncFn(dirname(path), { recursive: true, mode: 0o700 });
  try { return { status: "acquired", lock: publishCounterLock(path, dependencies), recovered: false }; }
  catch (error) { if (error?.code !== "EEXIST") return { status: "rejected", code: error?.message ?? "counter-lock-publish" }; }

  let observed;
  try { observed = readStableCounterLock(path, dependencies); }
  catch (error) {
    // An owner may release the public name, or a publisher may still hold its
    // private hard link, throughout the bounded stable-read retries. Both are
    // ordinary contention and must remain retryable by the caller. Persisted
    // malformed/unsafe lock state still fails closed under its existing code.
    if (error?.code === "ENOENT" || error?.message === "counter-lock-publishing") {
      return { status: "rejected", code: "counter-lock-busy" };
    }
    return { status: "rejected", code: "counter-lock-malformed" };
  }
  const state = counterLockOwnerState(observed, dependencies);
  if (state === "live") return { status: "rejected", code: "counter-lock-busy" };
  if (state !== "dead") return { status: "rejected", code: "counter-lock-owner-ambiguous" };

  const recoveryPath = `${path}.recovery`;
  let recovery;
  try { recovery = publishCounterLock(recoveryPath, dependencies); }
  catch (error) {
    if (error?.code === "EEXIST") {
      if (!existsSyncFn(recoveryPath)) return { status: "rejected", code: "counter-lock-recovery-raced" };
      let recoveryObserved;
      try { recoveryObserved = readStableCounterLock(recoveryPath, dependencies); }
      catch { return { status: "rejected", code: "counter-lock-recovery-malformed" }; }
      const recoveryState = counterLockOwnerState(recoveryObserved, dependencies);
      if (recoveryState !== "dead") return { status: "rejected", code: recoveryState === "live" ? "counter-lock-recovery-busy" : "counter-lock-owner-ambiguous" };
      const staleRecovery = `${recoveryPath}.dead.${process.pid}-${randomUUID()}`;
      try {
        renameSyncFn(recoveryPath, staleRecovery);
        if (!sameCounterLockIdentity(staleRecovery, recoveryObserved.identity, dependencies)) return { status: "rejected", code: "counter-lock-recovery-changed" };
        unlinkSyncFn(staleRecovery);
        recovery = publishCounterLock(recoveryPath, dependencies);
      } catch (takeoverError) { return counterLockRecoveryErrorResult(takeoverError); }
    } else return { status: "rejected", code: "counter-lock-recovery-failed" };
  }
  const quarantine = `${path}.dead.${process.pid}-${randomUUID()}`;
  let published = null;
  try {
    const current = readStableCounterLock(path, dependencies);
    if (!sameCounterLockIdentity(path, observed.identity, dependencies)
      || !current.identity.bytes.equals(observed.identity.bytes)
      || counterLockOwnerState(current, dependencies) !== "dead") return { status: "rejected", code: "counter-lock-changed" };
    renameSyncFn(path, quarantine);
    if (!sameCounterLockIdentity(quarantine, observed.identity, dependencies)) return { status: "rejected", code: "counter-lock-changed" };
    published = publishCounterLock(path, dependencies);
    unlinkSyncFn(quarantine);
    return { status: "acquired", lock: published, recovered: true };
  } catch (error) {
    // A lock this attempt published but could not finish recovering must not stay held: the retry of a benign race would otherwise wait on its own live lock.
    if (published !== null) try { releaseDispatchBudgetCounterLock(published, dependencies); } catch { /* best effort */ }
    return counterLockRecoveryErrorResult(error);
  }
  finally { releaseDispatchBudgetCounterLock(recovery, dependencies); }
}
