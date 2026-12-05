// SPDX-License-Identifier: SUL-1.0
//
// Candidate 33 (kernel-closure S2): the read-only planner of the settled pending states, moved out of lib/routine-repair.mjs byte for byte so
// that the kernel file lib/native-goldfish-host-state.mjs imports a leaf that has only `node:` imports instead of the whole routine-repair
// module (whose spawn edge to the repair scripts the closure rule cannot trace). No behaviour change; routine-repair.mjs imports it back.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

export const short = (error) => String(error?.reason ?? error?.message ?? error).replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, 240);

export const PENDING_NAME = /^pending-(claude|codex)-([a-f0-9]{64})\.json$/u;
const SETTLED_STATES = new Set(["integrated", "integrated-by-commit", "cancelled"]);
// Every authority record of a pending state carries the sha256 of the pending bytes in its name: authority-<kind>-<sha>.json or
// authority-<kind>-<sha>-<revision>.json (terminal, integration, check, scope, recheck, checkpoint, ...). The host state reader refuses
// any authority record whose pendingSha256 has no pending file (native-authority-orphan-prefix), so all of them travel together.
// 2026-10-30: heal moved only the terminal and integration records and so left orphans that locked every dispatch.
const authoritySiblingOf = (name, pendingSha256) => new RegExp(`^authority-[a-z][a-z-]*-${pendingSha256}(?:-\\d+)?\\.json$`, "u").test(name);
const agentSiblingOf = (pendingDir, entry, pendingSha256, pendingName) => {
  if (!entry.startsWith("agent-") || !entry.endsWith(".json")) return false;
  try {
    if (lstatSync(join(pendingDir, entry)).isSymbolicLink()) return false;
    const assoc = JSON.parse(readFileSync(join(pendingDir, entry), "utf8"));
    return assoc?.pendingSha256 === pendingSha256 || assoc?.pendingFile === pendingName;
  } catch { return false; }
};

/**
 * W7: which pending states of the reservation rows of `session-authority-repair inspect` may leave the authority namespace (read-only).
 * The settled rule itself is inspect's (integrated, integrated-by-commit, cancelled); it is not re-implemented here. A pending file is
 * retired only when its row is settled and it is a regular non-symlink file. The digest in a pending name is a key, not the sha256 of
 * its bytes; every authority record is named by the sha256 of the pending bytes (pendingSha256 in native-goldfish-host-state), so
 * all of them travel with it. Everything else is listed in `kept`.
 */
export function planSettledPending({ pendingDir, reservations }) {
  const retire = [], kept = [];
  let names = [];
  try { names = readdirSync(pendingDir); } catch { names = []; }
  for (const row of Array.isArray(reservations) ? reservations : []) {
    const name = typeof row?.pending === "string" ? row.pending : null;
    if (name === null) continue;
    const match = PENDING_NAME.exec(name);
    if (!match) { kept.push({ name: name.slice(0, 120), reason: "not a pending state file name" }); continue; }
    if (row.status === "unreadable") { kept.push({ name, reason: `status unreadable: ${short(row.reason ?? "no reason reported")}` }); continue; }
    if (!SETTLED_STATES.has(row.settled)) { kept.push({ name, reason: "not settled: its item reservation is open" }); continue; }
    const path = join(pendingDir, name);
    try {
      if (lstatSync(path).isSymbolicLink()) { kept.push({ name, reason: "a symlink is never moved" }); continue; }
      const pendingSha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
      const siblings = [];
      let blocked = null;
      for (const sibling of names.filter((entry) => authoritySiblingOf(entry, pendingSha256) || agentSiblingOf(pendingDir, entry, pendingSha256, name)).sort()) {
        if (lstatSync(join(pendingDir, sibling)).isSymbolicLink()) blocked = `${sibling} is a symlink`; else siblings.push(sibling);
      }
      if (blocked !== null) { kept.push({ name, reason: blocked }); continue; }
      retire.push({ name, settled: row.settled, dispatchId: typeof row.dispatchId === "string" ? row.dispatchId : null,
        sliceId: typeof row.sliceId === "string" ? row.sliceId : null, commit: typeof row.commit === "string" && /^[0-9a-f]{40}$/u.test(row.commit) ? row.commit : null, siblings });
    } catch (error) { kept.push({ name, reason: `cannot be checked: ${short(error)}` }); }
  }
  return { retire, kept };
}
