#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Thin PreToolUse hook wrapper around lib/worktree-count-check.mjs. Advisory
 * only: exit 0 (allow) unless a mismatch was RESOLVED on this event, in which
 * case exit 1 (allow + stderr warning) -- never exit 2/block, because this
 * check cannot un-launch a dispatch that already ran. Fail-open on anything it
 * cannot read/resolve.
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

import {
  evaluateWorktreeCountCheckEvent,
  formatWorktreeIsolationMismatch,
} from "../lib/worktree-count-check.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
// Opt-in diagnostic: nothing is imported or written unless PIPELINE_AUTHORITY_TRACE is exactly "1".
// C71 R3a: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isGovernanceHookEntry(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));
if (process.env.PIPELINE_AUTHORITY_TRACE === "1" && LAUNCHED_AS_HOOK) await (await import("../lib/authority-trace-hook.mjs")).installHookAuthorityTrace();

/**
 * The rule body as an in-process evaluator (ADR-0127 D2, design slice S2b): returns `{ exitCode, stdout, stderr }` and never
 * exits or touches a process stream. `input` is the parsed event, null when it was unparseable; `ctx.raw` (the stdin text) tells
 * an unparseable event (no opinion) from the literal JSON `null`; `ctx.cwd` is where `git` runs.
 */
export async function evaluatePreToolUse(input, ctx = {}) {
  if (input === null) {
    try { JSON.parse(String(ctx.raw)); } catch { return { exitCode: 0, stdout: "", stderr: "" }; } // unreadable input -> no opinion
  }

  const startPath = ctx.cwd ?? process.cwd();
  const commonDirResult = spawnSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: startPath, encoding: "utf8", ...(ctx.env ? { env: ctx.env } : {}) },
  );
  if (!commonDirResult || commonDirResult.status !== 0) return { exitCode: 0, stdout: "", stderr: "" }; // not a repo -> no opinion
  const commonDir = commonDirResult.stdout.trim();

  const { resolved } = evaluateWorktreeCountCheckEvent({
    toolInput: input?.tool_input,
    transcriptPath: input?.transcript_path,
    commonDir,
    startPath,
  });

  const message = formatWorktreeIsolationMismatch(resolved);
  if (message) return { exitCode: 1, stdout: "", stderr: `${message}\n` };
  return { exitCode: 0, stdout: "", stderr: "" };
}

// Direct invocation (the host starts this file as a process): the stand-down, stdin, then the evaluator, exactly as before.
if (LAUNCHED_AS_HOOK) {
  // Repository admission precedes hook input hardening and all governed effects.
  if (!observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);

  let raw;
  let input;
  try {
    raw = readFileSync(0, "utf8");
    input = JSON.parse(raw);
  } catch {
    process.exit(0); // unreadable input -> no opinion
  }

  const verdict = await evaluatePreToolUse(input, { raw, env: process.env, cwd: process.cwd() });
  if (verdict.stdout) process.stdout.write(verdict.stdout);
  if (verdict.stderr) process.stderr.write(verdict.stderr);
  process.exit(verdict.exitCode);
} else if (LAUNCH_UNDETERMINED) {
  process.stderr.write("BLOCKED (guard-worktree-isolation, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}
