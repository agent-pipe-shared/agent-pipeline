// SPDX-License-Identifier: SUL-1.0

/**
 * The two pieces of the pipeline-start preflight that hooks reach: the plugin-manifest
 * version resolver and the bootstrap scratch lifecycle. They live in lib so a hook imports
 * them without reaching into scripts/ (candidate 33 layer order); scripts/pipeline-start-preflight.mjs
 * imports and re-exports the same names.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  bindScratchDescriptor,
  resolveRunnerHostPid,
  retireOrphanScratchDescriptors,
} from "./session-cleanup-recovery.mjs";

/**
 * The ONE place this file resolves "what version is this loaded plugin
 * distribution" -- reads the plugin's own manifest file directly
 * (`.claude-plugin/plugin.json` for Claude, `plugin.json` for Antigravity,
 * and `.codex-plugin/plugin.json` for Codex).
 * `observePipelineStartPreflight` uses this for its own `version` field below;
 * `antigravity-start-hint.mjs` imports it directly for the SAME resolution
 * rather than re-deriving a second one (NVA-ARMEDPROOF-1) -- a lock's
 * recorded version must trace to this exact function, or a drift between two
 * independently-written manifest readers could silently un-bind the proof
 * from the build it is supposed to name.
 */
export function resolvePluginManifestVersion(pluginRoot, runner, read = readFileSync) {
  const manifestRelativePath = runner === "claude"
    ? ".claude-plugin/plugin.json"
    : runner === "antigravity"
      ? "plugin.json"
      : ".codex-plugin/plugin.json";
  try {
    const manifest = JSON.parse(read(resolve(pluginRoot, manifestRelativePath), "utf8"));
    return typeof manifest?.version === "string" && manifest.version.trim() !== "" ? manifest.version : null;
  } catch {
    return null;
  }
}
export const SCRATCH_LIFECYCLE_SCHEMA = "pipeline.bootstrap-scratch-lifecycle.v1";

/**
 * The scratch-descriptor lifecycle's two BOOTSTRAP events, in the order the backlog item
 * (2026-08-08-the-scratch-cleanup-mechanism-exists-but-no-event-calls-it.md) requires after
 * the PO's correction: sweep the PREVIOUS session's orphans first, then bind this session's
 * own directory. Neither event is the close — a close is the least reliable moment to
 * schedule cleanup, because the sessions whose scratch directories most need collecting are
 * exactly the ones that ended abruptly and never reached one. Correctness therefore comes
 * from the sweep alone, and `releaseScratchDescriptor` stays a fast path nothing depends on.
 *
 * The sweep is descriptor-bound, never a wholesale clear: `retireOrphanScratchDescriptors`
 * removes only the exact directory a verified-dead session's own descriptor claims, re-reading
 * and re-validating each descriptor immediately before deleting. A bootstrap runs against a
 * tree whose other contents it did not create, so that binding matters more here, not less.
 *
 * FAIL-OPEN, ALWAYS. This is housekeeping attached to the bootstrap, never a gate on it: any
 * fault is recorded as a typed code and the bootstrap continues. Faults carry the library's
 * own `WT-*` codes only — never a message or a path, which is what would leak a machine-local
 * directory layout into a bootstrap log.
 *
 * SESSION IDENTITY: binding needs a stable per-session id and the preflight has no session
 * identity of its own (it reads no hook stdin, where `session_id` is delivered). A caller
 * that knows its own id supplies it via `PIPELINE_SCRATCH_SESSION_ID`; otherwise the session's
 * own `CLAUDE_CODE_SESSION_ID`, which a Claude session's shell carries, is used (D54, E37 (a):
 * observed, not authenticated, the identity late binding already uses). Without either this
 * reports `unbound-no-session-identity` and performs the sweep only. Inventing an id per
 * invocation is deliberately NOT done — it would mint a fresh descriptor on every bootstrap
 * that no later sweep could ever match to a dead process, which is the unbounded growth this
 * whole mechanism exists to stop. The sweep keeps this session's own descriptor, and the bind
 * anchors it to the runner host rather than this one-shot process (`resolveRunnerHostPid`).
 *
 * NO PRE-EXISTING scratch/, NO SWEEP. Both `retireOrphanScratchDescriptors` and
 * `bindScratchDescriptor` resolve their scratch root via `physicalScratchRoot`, which
 * `mkdirSync`s `scratch/` unconditionally — including in a project where it never existed. A
 * consumer project's `.gitignore` predating onboarding does not ignore `scratch/`, so that
 * unconditional create dirties the tree on the very first bootstrap and can trip
 * `security-scan.mjs`'s dirty-tree refusal. Nothing can be bound to sweep if `scratch/` never
 * existed, so checking existence FIRST and skipping the whole lifecycle when it is absent loses
 * nothing: it only reaches (2) whether `rootDir` itself resolves at all, which the existing
 * fail-open path below still handles unchanged.
 */
export function runBootstrapScratchLifecycle({
  rootDir = process.cwd(),
  env = process.env,
  deps = {},
} = {}) {
  if (existsSync(rootDir) && !existsSync(resolve(rootDir, "scratch"))) {
    return {
      schema: SCRATCH_LIFECYCLE_SCHEMA,
      sweep: null,
      binding: { status: "skipped-no-scratch-directory" },
      faults: [],
    };
  }
  const faults = [];
  const faultCode = (error) => String(error?.code ?? "unknown");
  const sessionId = [env.PIPELINE_SCRATCH_SESSION_ID, env.CLAUDE_CODE_SESSION_ID]
    .find((value) => typeof value === "string" && value !== "") ?? null;
  let sweep = null;
  try {
    const retired = retireOrphanScratchDescriptors({ rootDir, deps, currentSessionId: sessionId });
    sweep = { retiredCount: retired.retiredCount, retainedCount: retired.retained.length };
  } catch (error) {
    faults.push(`sweep:${faultCode(error)}`);
  }
  let binding = { status: "unbound-no-session-identity" };
  if (sessionId !== null) {
    try {
      const bound = bindScratchDescriptor({ rootDir, sessionId, deps: { pidFn: () => resolveRunnerHostPid(), ...deps } });
      binding = { status: bound.status, scratchRelativePath: bound.scratchRelativePath };
    } catch (error) {
      binding = { status: "unavailable" };
      faults.push(`bind:${faultCode(error)}`);
    }
  }
  return { schema: SCRATCH_LIFECYCLE_SCHEMA, sweep, binding, faults };
}
