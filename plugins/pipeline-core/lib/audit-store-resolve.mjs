// SPDX-License-Identifier: SUL-1.0
/**
 * C75 AK2 (PO tile 2026-12-03): the ONE place that says which independent audit store a post-push step uses. It is its own module, with
 * lib/machine-plane.mjs as its only first-party import, because scripts/push-init.mjs is a never-liftable guard kernel path and the kernel
 * closure (lib/guard-maintenance-window-kernel-closure.test.mjs GMWKC01) must not pull the whole run audit manifest module in.
 * lib/run-audit-manifest.mjs re-exports it, so its callers are unchanged.
 */
import { readMachinePlane } from "./machine-plane.mjs";

/**
 * The explicit flag wins; then the machine-plane `auditStore` (read through readMachinePlane); then PIPELINE_AUDIT_STORE (kept for
 * compatibility); otherwise none. Returns `{ store, source }` (`flag`, `machine-plane`, `environment`, `none`) and, when the machine plane
 * holds an invalid value, an `openItem` (`audit store setting invalid: <code>`) beside the next source. Never throws; the store is still
 * checked by run-audit-manifest's checkedStore when it is used.
 */
export function resolveAuditStore({ flag = null, env = process.env, dependencies = {} } = {}) {
  if (typeof flag === "string" && flag !== "") return { store: flag, source: "flag" };
  let openItem = null;
  try {
    const read = readMachinePlane(dependencies);
    if (read.status === "valid" && typeof read.plane.auditStore === "string") return { store: read.plane.auditStore, source: "machine-plane" };
    if (read.status === "invalid" && read.code === "MP-AUDIT-STORE") openItem = "audit store setting invalid: MP-AUDIT-STORE (the machine plane auditStore must be an absolute directory path outside any repository); repair: correct or remove auditStore in the machine plane file";
  } catch { /* an unreadable machine plane is no setting */ }
  const fromEnv = env?.PIPELINE_AUDIT_STORE;
  return { store: typeof fromEnv === "string" && fromEnv !== "" ? fromEnv : null, source: typeof fromEnv === "string" && fromEnv !== "" ? "environment" : "none", ...(openItem === null ? {} : { openItem }) };
}
