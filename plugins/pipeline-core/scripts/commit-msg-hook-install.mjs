#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Installs a repository-local `commit-msg` backstop for GIT-03. The hook reads
 * Git's finished message file and delegates all policy decisions to the pure
 * `finishedCommitMessageFindings()` API. Installation is explicit and never a
 * side effect of importing this module.
 *
 * The installed shim, implementation and marker have their own namespace. A
 * pre-existing hook, an incomplete managed installation, unreadable state, or
 * content changed after installation is never overwritten or removed.
 */
import { rmdirSync, unlinkSync } from "node:fs";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ensureHardenedPrivateDirectory } from "../lib/hardened-private-directory.mjs";


// ESM hoists this import; it sits beside its only use so the change stays one local edit.
import { DECLINE_MARKER_SCHEMA, resolveGitPaths, stateDir, markerPath, implPath, declineMarkerPath, inspectManagedInstall, planInstall, atomicWrite, applyInstall } from "../lib/commit-msg-hook-install-core.mjs";
export { INSTALLER_VERSION, MARKER_SCHEMA, DECLINE_MARKER_SCHEMA, posixSingleQuote, renderShim, renderImpl, planInstall, applyInstall } from "../lib/commit-msg-hook-install-core.mjs";

/** Records a reversible local decision not to install this optional hook.  The
 * marker never wins over an actual hook: `planInstall` inspects the hook first,
 * so a later managed or foreign hook remains visible and is never overwritten. */
export function planDecline({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  return { status: "ready", commonDir: paths.commonDir };
}

export function applyDecline({ rootDir } = {}) {
  const plan = planDecline({ rootDir });
  if (plan.status !== "ready") return plan;
  const marker = { schema: DECLINE_MARKER_SCHEMA, declinedAt: new Date().toISOString() };
  ensureHardenedPrivateDirectory(plan.commonDir, stateDir(plan.commonDir));
  atomicWrite(declineMarkerPath(plan.commonDir), `${JSON.stringify(marker, null, 2)}\n`, 0o600);
  return { status: "declined", declinedAt: marker.declinedAt };
}

export function planRemoval({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  const inspected = inspectManagedInstall(paths.commonDir, paths.hookPath);
  if (inspected.status === "absent") return { status: "nothing-to-remove", hookPath: paths.hookPath };
  if (inspected.status === "verified") return { status: "ready", ...paths, implPath: inspected.implPath };
  return inspected;
}

export function applyRemoval({ rootDir } = {}) {
  const plan = planRemoval({ rootDir });
  if (plan.status !== "ready") {
    return { ...plan, status: plan.status.startsWith("refused-") ? plan.status : `refused-${plan.status}` };
  }
  unlinkSync(plan.hookPath);
  unlinkSync(plan.implPath);
  unlinkSync(markerPath(plan.commonDir));
  try { rmdirSync(stateDir(plan.commonDir)); } catch { /* retain nonempty shared state */ }
  return { status: "removed", hookPath: plan.hookPath };
}

if (isDirectInvocation(import.meta.url)) {
  const [verb] = process.argv.slice(2);
  const rootDir = process.cwd();
  // Keep the thrown error's OWN typed refusal code (PB-WINDOWS-ASSURANCE, ...): a typed code is a
  // hyphenated upper-case identifier, which cannot carry a path or message text. Only an error with
  // no typed code (a plain Error, or a bare errno such as EACCES) falls back. Mirrors pre-push.
  const installOrRefusal = () => {
    try {
      return applyInstall({ rootDir, onProgress: ({ phase, completed, total }) => {
        console.error(`[pipeline-core] hook snapshot ${phase} ${completed}/${total}`);
      } });
    } catch (error) {
      const code = typeof error?.code === "string" && error.code.length <= 64 && /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(error.code)
        ? error.code : "COMMITMSG-INSTALL-UNAVAILABLE";
      return { status: "refused", code };
    }
  };
  const result = verb === "--install"
    ? installOrRefusal()
    : verb === "--remove"
      ? applyRemoval({ rootDir })
      : verb === "--plan-install"
        ? planInstall({ rootDir })
    : verb === "--plan-remove"
      ? planRemoval({ rootDir })
      : verb === "--decline"
        ? applyDecline({ rootDir })
      : null;
  if (!result) {
    console.error("usage: commit-msg-hook-install.mjs --plan-install|--install|--plan-remove|--remove|--decline");
    process.exit(2);
  }
  console.log(JSON.stringify(result, null, 2));
  if ((verb === "--install" && !["installed", "upgraded"].includes(result.status)) || (verb === "--remove" && result.status !== "removed") || (verb === "--decline" && result.status !== "declined")) process.exitCode = 1;
}
