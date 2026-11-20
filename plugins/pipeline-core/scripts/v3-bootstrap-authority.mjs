#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Read-only public V3 bootstrap authority validator.
 *
 * Consumer roots are not required to ship setup.mjs. The V3 migration owns
 * the source and every runtime projection, while this common reader also
 * requires the current private native Codex readback before returning ready.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseYaml } from "../lib/yaml-lite.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { RUNNERS_WITHOUT_NATIVE_READBACK, diagnostic, rejected, validateV3BootstrapAuthority } from "../lib/v3-bootstrap-authority-core.mjs";
export { validateV3BootstrapAuthority } from "../lib/v3-bootstrap-authority-core.mjs";

function parseArgs(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--root") {
      const root = args[index + 1];
      if (!root || root.startsWith("--")) return { error: "--root requires a project directory" };
      parsed.root = root;
      index += 1;
    } else if (arg === "--runner") {
      const runner = args[index + 1];
      if (runner !== "claude" && runner !== "codex" && runner !== "antigravity") {
        return { error: '--runner requires "claude", "codex" or "antigravity"' };
      }
      parsed.runner = runner;
      index += 1;
    } else if (arg === "--help" || arg === "-h") parsed.help = true;
    else return { error: `unknown argument: ${arg}` };
  }
  if (!parsed.help && !parsed.root) return { error: "--root is required" };
  return parsed;
}

/**
 * Derives the CLI's runner from the project's own V3 source when `--runner`
 * is not given on the command line. This replicates (does not import) the
 * canonical `selectedRunner(root, fs)` derivation in
 * `../lib/project-onboarding-v3.mjs:934` -- that lib already imports
 * `validateV3BootstrapAuthority` FROM this file, so importing back from it
 * would be circular. Returns `null` on any missing/unreadable/ambiguous
 * source; a `null` result deliberately keeps the caller on the Codex
 * fail-closed path (`RUNNERS_WITHOUT_NATIVE_READBACK.has(null)` is false).
 */
function deriveCliRunner(root, deps = {}) {
  try {
    const raw = (deps.readFileSync ?? readFileSync)(join(root, "pipeline.user.yaml"), "utf8");
    const declared = parseYaml(raw)?.runners;
    const selected = declared?.default;
    return (selected === "claude" || selected === "codex" || selected === "antigravity")
      && Array.isArray(declared?.enabled)
      && declared.enabled.includes(selected)
      ? selected
      : null;
  } catch {
    return null;
  }
}

function declaredRunnerEnabled(root, runner, deps = {}) {
  try {
    const raw = (deps.readFileSync ?? readFileSync)(join(root, "pipeline.user.yaml"), "utf8");
    const declared = parseYaml(raw)?.runners;
    return Array.isArray(declared?.enabled) && declared.enabled.includes(runner);
  } catch { return false; }
}

export function main(args = process.argv.slice(2), {
  write = process.stdout.write.bind(process.stdout),
  deps = {},
} = {}) {
  const options = parseArgs(args);
  if (options.help) {
    write("Usage: node plugins/pipeline-core/scripts/v3-bootstrap-authority.mjs --root <project-dir> [--runner claude|codex|antigravity]\n");
    return 0;
  }
  if (options.error) {
    write(`${options.error}\n`);
    return 2;
  }
  const runner = options.runner ?? deriveCliRunner(options.root, deps);
  let result = validateV3BootstrapAuthority({ rootDir: options.root, deps, runner });
  // An explicit CLI runner is a request to bootstrap that installed runner,
  // unlike the library's pre-enablement intake inspection. Do not advertise
  // CLI readiness for a runner the project has not enabled yet.
  if (result.status === "ready" && options.runner && !declaredRunnerEnabled(result.root, runner, deps)) {
    result = rejected(result.root, [diagnostic(
      "$.runners.enabled",
      "v3_runner_not_enabled",
      "the requested runner is not enabled by the current V3 project source",
      "enable the runner through the explicit V3 migration workflow before bootstrap",
    )], { source: result.source, sourceKind: result.sourceKind, runner });
  }

  // AGY-FIX-PUSHGUARD: this function previously also installed a `.git/hooks/pre-push`
  // script here ("to prevent sub-process push evasion"). That workaround is removed --
  // not repaired -- because it does not live at the right layer: writing a git hook is
  // out of this validator's authority, per-checkout (never reaches a consumer's actual
  // installed plugin path, which `plugins/pipeline-core/hooks/guard-push.mjs` -- a path
  // relative to THIS repository's own source checkout -- silently assumed), and, as
  // shipped, fails OPEN (an unconditional `exit 0`) whenever none of its three named
  // environment variables happen to be set in whatever process actually runs the push.
  // `po-guarded-push.mjs`'s own header already documents the invariant this silently
  // broke: "There are no actual git hooks installed ... guard-push only intercepts an
  // agent's own Bash/PowerShell tool calls inside a session." The sub-process-mediated
  // push this workaround targeted is a residual, documented gap of every PreToolUse
  // command-line guard (see `lib/protected-test-paths.mjs`'s "NOT COVERED" section for
  // the identical class of effect on the write lane) -- not a defect this validator, or
  // any other PreToolUse guard, can close by construction.
  if (result.status === "ready" && process.env.ANTIGRAVITY_SESSION_ID) {
    // Neither `AGY_DANGEROUSLY_SKIP_PERMISSIONS` nor `BWRAP_ACTIVE` is a variable this
    // codebase, or bubblewrap itself, sets or reads anywhere else (repository grep,
    // 2026-08-23) -- a heuristic keyed on either would be fabricated evidence, not a
    // real signal. This warning is honest about what it cannot verify instead: whether
    // OS-level sandbox containment (Layer 1, e.g. the `--sandbox` flag) is actually
    // active for this process. Unconditional for every Antigravity session; stderr
    // only, never a failure -- the previous string was also unconditionally broken
    // (escaped `\n`/`\x1b[...]` inside an ordinary double-quoted string print literal
    // backslash-n and backslash-x1b instead of a newline and a colour code).
    process.stderr.write("\n\x1b[33mWarning: This Antigravity session cannot verify from within itself whether OS-level filesystem and network containment (Layer 1, e.g. the `--sandbox` flag) is active. Malicious or compromised sub-processes may escape the intended boundaries if it is not.\x1b[0m\n\n");
  }

  write(`${JSON.stringify(result, null, 2)}\n`);
  return result.status === "ready" ? 0 : 1;
}

if (isDirectInvocation(import.meta.url)) process.exit(main());
