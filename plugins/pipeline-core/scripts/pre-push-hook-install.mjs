#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * pre-push-hook-install — installs/removes a git-level `.git/hooks/pre-push` backstop
 * for guard-push.mjs's Push-Gate (NVA-PREPUSH-1).
 *
 * WHY THIS FILE EXISTS
 *   guard-push.mjs (plugins/pipeline-core/hooks/guard-push.mjs) only intercepts an
 *   agent's own Bash/PowerShell tool calls inside a live, supervised session. A push
 *   issued by a sub-process the session merely spawns, by a human running `git push`
 *   directly, or after the plugin hook layer has failed to load at all, is invisible to
 *   it -- see plugins/pipeline-core/lib/protected-test-paths.mjs ("NOT COVERED").
 *   Commit a8f861cc removed an earlier, broken attempt at exactly this same file: it
 *   fell open whenever no session env var was set, hardcoded a repo-relative guard
 *   path, and reconstructed `git push $1` from argv even though git's own pre-push
 *   contract delivers ref updates on stdin, not argv. This rebuild fixes all three
 *   (see generated hook's own header, `renderImpl` below, for the point-by-point fix).
 *
 * WHAT THIS INSTALLS
 *   Two files, both generated, both attributed to this script's own version:
 *     - `<git-common-dir>/hooks/pre-push` (or wherever `core.hooksPath` points): a tiny
 *       POSIX `/bin/sh` shim. A shim, not the real logic, because a bare hook file
 *       (no `.mjs` extension) has ambiguous Node module-type detection across the wide
 *       range of Node versions a consumer project might run; `exec`-ing a real `.mjs`
 *       file removes that ambiguity entirely regardless of Node version.
 *     - `<git-common-dir>/agent-pipeline/pre-push-hook/impl.mjs`: the actual ESM
 *       evaluation logic, importing the pipeline's OWN already-exported lib helpers
 *       (never a copy) from an absolute path fixed at this exact install.
 *   Plus an install marker at `<git-common-dir>/agent-pipeline/pre-push-hook/
 *   install-marker.json` recording what was written and its content hash, so removal
 *   can prove it is deleting exactly what THIS installer wrote and never a hook a human
 *   already had (`planInstall`/`planRemoval` below).
 *
 * NOT installed anywhere as a side effect of running this script directly -- callers
 * decide when to `applyInstall`. NVA-PREPUSH-1 explicitly does not install it into this
 * repository's own checkout (a release is mid-flight).
 */
import { existsSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ensureHardenedPrivateDirectory } from "../lib/hardened-private-directory.mjs";


function readMarker(commonDir) {
  return readMarkerRecord(commonDir)?.marker ?? null;
}

// ESM hoists this import; it sits beside its only use so the extraction stays one local change.
import { DECLINE_MARKER_SCHEMA, sha256, resolveGitPaths, markerPath, implPath, declineMarkerPath, readMarkerRecord, renderImpl, planInstall, applyInstall } from "../lib/pre-push-hook-install-core.mjs";
export { INSTALLER_VERSION, MARKER_SCHEMA, DECLINE_MARKER_SCHEMA, renderShim, renderImpl, planInstall, applyInstall } from "../lib/pre-push-hook-install-core.mjs";

/** Read-only: whether a decline can be recorded (mirrors `planInstall`'s
 * fail-closed root resolution; declining never inspects hook content). */
export function planDecline({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  return { status: "ready", commonDir: paths.commonDir };
}

/** Writes the decline marker only -- never touches the hook, its impl file, or the
 * install marker. Declining is always reversible: a later `applyInstall` call is
 * governed entirely by `planInstall`'s hook-presence checks above, which run before
 * the decline check and are therefore never blocked by a decline record. */
export function applyDecline({ rootDir } = {}) {
  const plan = planDecline({ rootDir });
  if (plan.status !== "ready") return plan;
  const { commonDir } = plan;
  const marker = {
    schema: DECLINE_MARKER_SCHEMA,
    declinedAt: new Date().toISOString(),
  };
  ensureHardenedPrivateDirectory(commonDir, join(commonDir, "agent-pipeline", "pre-push-hook"));
  writeFileSync(declineMarkerPath(commonDir), `${JSON.stringify(marker, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  return { status: "declined", declinedAt: marker.declinedAt };
}

/** Read-only: whether removal can safely proceed. */
export function planRemoval({ rootDir } = {}) {
  const paths = resolveGitPaths(rootDir);
  if (!paths) return { status: "repository-unresolved" };
  const { commonDir, hookPath } = paths;
  const marker = readMarker(commonDir);
  if (!marker) return { status: "nothing-to-remove", hookPath };
  if (!existsSync(hookPath)) return { status: "already-absent", hookPath };
  let current;
  try {
    current = readFileSync(hookPath, "utf8");
  } catch {
    return { status: "unreadable-hook", hookPath };
  }
  if (sha256(current) !== marker.hookSha256) {
    return { status: "refused-modified-hook", hookPath, detail: "the installed hook was modified since installation; removal refused" };
  }
  return { status: "ready", hookPath, commonDir, marker };
}

/** Deletes exactly what THIS installer wrote (hook, impl, marker) -- never a foreign or
 * human-modified hook. See `planRemoval` above for the exact refusal conditions. */
export function applyRemoval({ rootDir } = {}) {
  const plan = planRemoval({ rootDir });
  if (plan.status !== "ready") return plan;
  const { commonDir, hookPath } = plan;
  unlinkSync(hookPath);
  try { unlinkSync(implPath(commonDir)); } catch { /* already absent -- fine */ }
  try { unlinkSync(markerPath(commonDir)); } catch { /* already absent -- fine */ }
  try { rmdirSync(join(commonDir, "agent-pipeline", "pre-push-hook")); } catch { /* not empty or absent -- fine, never forced */ }
  return { status: "removed", hookPath };
}

// ---- CLI -----------------------------------------------------------------------------
if (isDirectInvocation(import.meta.url)) {
  const [verb] = process.argv.slice(2);
  const rootDir = process.cwd();
  if (verb === "--install") {
    try {
      const result = applyInstall({ rootDir, onProgress: ({ phase, completed, total }) => {
        console.error(`[pipeline-core] hook snapshot ${phase} ${completed}/${total}`);
      } });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.status === "installed" ? 0 : 1);
    } catch (error) {
      // Keep the thrown error's OWN typed refusal code (GHS-*, PB-WINDOWS-ASSURANCE, ...): a typed
      // code is a hyphenated upper-case identifier, which cannot carry a path or message text. Only an
      // error with no typed code (a plain Error, or a bare errno such as EACCES) falls back.
      const code = typeof error?.code === "string" && error.code.length <= 64 && /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/.test(error.code)
        ? error.code : "PREPUSH-INSTALL-UNAVAILABLE";
      console.log(JSON.stringify({ status: "refused", code }));
      process.exit(1);
    }
  } else if (verb === "--remove") {
    const result = applyRemoval({ rootDir });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.status === "removed" ? 0 : 1);
  } else if (verb === "--plan-install") {
    console.log(JSON.stringify(planInstall({ rootDir }), null, 2));
  } else if (verb === "--plan-remove") {
    console.log(JSON.stringify(planRemoval({ rootDir }), null, 2));
  } else if (verb === "--decline") {
    const result = applyDecline({ rootDir });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.status === "declined" ? 0 : 1);
  } else {
    console.error("usage: pre-push-hook-install.mjs --plan-install|--install|--plan-remove|--remove|--decline");
    process.exit(2);
  }
}
